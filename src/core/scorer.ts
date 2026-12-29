import type {
  BloatReport,
  CategoryScore,
  DeadCodeReport,
  GateResult,
  GateViolation,
  GraphReport,
  HealthScore,
  Issue,
  Recommendation,
  SecurityReport,
} from './types.js';
import type { Severity, ThresholdConfig } from '../utils/config.js';

const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function clampScore(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)));
}

/** Diminishing-returns penalty curve so findings scale smoothly on small and large repos. */
function curvePenalty(points: number, scale = 30): number {
  if (points <= 0) return 0;
  return 100 * (1 - Math.exp(-points / scale));
}

export function gradeForScore(score: number): HealthScore['grade'] {
  if (score >= 95) return 'A+';
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export interface ScoreInputs {
  totalFiles: number;
  graph: GraphReport;
  deadCode: DeadCodeReport;
  bloat: BloatReport;
  security: SecurityReport;
  thresholds: ThresholdConfig;
}

/** Calculate weighted 0–100 health scores across 5 categories plus prioritized actions. */
export function calculateHealthScore(input: ScoreInputs): HealthScore {
  const { totalFiles, graph, deadCode, bloat, security, thresholds } = input;
  const denom = Math.max(1, totalFiles);

  // 1. Architecture (25%)
  const runtimeCycles = graph.cycles.filter((c) => !c.isTypeOnly).length;
  const typeCycles = graph.cycles.filter((c) => c.isTypeOnly).length;
  const highCouplingNodes = graph.nodes.filter((n) => n.fanOut >= 12).length;
  const archPenalty =
    runtimeCycles * 16 +
    typeCycles * 4 +
    (highCouplingNodes / denom) * 45 +
    (graph.orphanCount / denom) * 18;
  const architecture = clampScore(100 - curvePenalty(archPenalty, 75));

  // 2. Hygiene / Dead Code (25%)
  const deadFileRatio = deadCode.unusedFiles.length / denom;
  const unusedExportWeight = deadCode.unusedExports.length / Math.max(4, denom);
  const hygienePenalty =
    deadFileRatio * 120 + unusedExportWeight * 40 + deadCode.unusedDependencies.length * 7;
  const hygiene = clampScore(100 - curvePenalty(hygienePenalty, 70));

  // 3. Performance / Bloat (20%)
  const oversizedCount = bloat.hotspots.filter(
    (h) => h.flags.includes('oversized-lines') || h.flags.includes('oversized-bytes'),
  ).length;
  const heavyPenalty = bloat.heavyPackages.reduce(
    (acc, pkg) => acc + Math.min(18, pkg.estimatedGzipKb / 6),
    0,
  );
  const perfPenalty =
    (oversizedCount / denom) * 90 +
    heavyPenalty +
    bloat.duplicateGroups.length * 8 +
    bloat.largeAssets.length * 10;
  const performance = clampScore(100 - curvePenalty(perfPenalty, 75));

  // 4. Complexity (15%)
  const complexFiles = bloat.hotspots.filter((h) => h.flags.includes('high-complexity')).length;
  const deepFiles = bloat.hotspots.filter((h) => h.flags.includes('deep-nesting')).length;
  const longFnFiles = bloat.hotspots.filter((h) => h.flags.includes('long-function')).length;
  const compPenalty =
    (complexFiles * 10 + deepFiles * 6 + longFnFiles * 6) / Math.max(1, denom / 8);
  const complexity = clampScore(100 - curvePenalty(compPenalty, 65));

  // 5. Security (15%)
  const sevWeights: Record<Severity, number> = {
    critical: 35,
    high: 18,
    medium: 7,
    low: 2.5,
    info: 0.5,
  };
  const secPenalty = security.findings.reduce((acc, f) => acc + sevWeights[f.severity], 0);
  const secScore = clampScore(100 - curvePenalty(secPenalty, 60));

  const categories: CategoryScore[] = [
    {
      name: 'architecture',
      label: 'Architecture',
      score: architecture,
      weight: 0.25,
      rawPenalty: Number(archPenalty.toFixed(2)),
      scale: 75,
      deduction: 100 - architecture,
      weightedContribution: Number((architecture * 0.25).toFixed(2)),
      summary:
        graph.cycles.length === 0
          ? 'No circular dependencies detected.'
          : `${runtimeCycles} runtime cycle(s), ${typeCycles} type-only cycle(s).`,
    },
    {
      name: 'hygiene',
      label: 'Dead Code Hygiene',
      score: hygiene,
      weight: 0.25,
      rawPenalty: Number(hygienePenalty.toFixed(2)),
      scale: 70,
      deduction: 100 - hygiene,
      weightedContribution: Number((hygiene * 0.25).toFixed(2)),
      summary: `${deadCode.unusedFiles.length} unused file(s), ${deadCode.unusedExports.length} unused export(s), ${deadCode.unusedDependencies.length} unused dep(s).`,
    },
    {
      name: 'performance',
      label: 'Bundle & Bloat',
      score: performance,
      weight: 0.2,
      rawPenalty: Number(perfPenalty.toFixed(2)),
      scale: 75,
      deduction: 100 - performance,
      weightedContribution: Number((performance * 0.2).toFixed(2)),
      summary: `${oversizedCount} oversized file(s), ${bloat.heavyPackages.length} heavy package(s), ${bloat.largeAssets.length} large asset(s).`,
    },
    {
      name: 'complexity',
      label: 'Maintainability',
      score: complexity,
      weight: 0.15,
      rawPenalty: Number(compPenalty.toFixed(2)),
      scale: 65,
      deduction: 100 - complexity,
      weightedContribution: Number((complexity * 0.15).toFixed(2)),
      summary: `${complexFiles} file(s) exceed complexity ${thresholds.maxComplexity}.`,
    },
    {
      name: 'security',
      label: 'Security & Risk',
      score: secScore,
      weight: 0.15,
      rawPenalty: Number(secPenalty.toFixed(2)),
      scale: 60,
      deduction: 100 - secScore,
      weightedContribution: Number((secScore * 0.15).toFixed(2)),
      summary:
        security.findings.length === 0
          ? 'No offline security issues detected.'
          : `${security.findings.length} finding(s) across dependencies and source.`,
    },
  ];

  const overall = clampScore(categories.reduce((sum, cat) => sum + cat.score * cat.weight, 0));

  // Build prioritized recommendations
  const recommendations: Recommendation[] = [];
  const criticalCount = security.findings.filter((f) => f.severity === 'critical').length;
  const highSecCount = security.findings.filter((f) => f.severity === 'high').length;

  if (criticalCount > 0 || highSecCount > 0) {
    recommendations.push({
      priority: 1,
      impact: 'high',
      effort: 'low',
      category: 'security',
      title: `Resolve ${criticalCount + highSecCount} critical/high security finding(s)`,
      detail:
        'Rotate any flagged credentials, remove committed secrets, and patch affected dependencies first.',
    });
  }
  if (runtimeCycles > 0) {
    const first = graph.cycles.find((c) => !c.isTypeOnly);
    recommendations.push({
      priority: 2,
      impact: 'high',
      effort: 'medium',
      category: 'architecture',
      title: `Break ${runtimeCycles} runtime circular dependenc${runtimeCycles === 1 ? 'y' : 'ies'}`,
      detail: first
        ? `Start with ${first.files.join(' → ')} by extracting shared types/helpers into a lower-level module.`
        : 'Extract shared interfaces and helpers to restore a strict DAG.',
      command: 'repoprobe graph . --cycles-only',
    });
  }
  if (deadCode.unusedDependencies.length > 0) {
    const names = deadCode.unusedDependencies
      .slice(0, 4)
      .map((d) => d.name)
      .join(', ');
    recommendations.push({
      priority: 3,
      impact: 'medium',
      effort: 'low',
      category: 'hygiene',
      title: `Remove ${deadCode.unusedDependencies.length} unused dependenc${deadCode.unusedDependencies.length === 1 ? 'y' : 'ies'}`,
      detail: `Candidates include: ${names}. Pruning cuts install time, attack surface, and bundle size.`,
    });
  }
  if (deadCode.unusedFiles.length > 0) {
    recommendations.push({
      priority: 4,
      impact: 'medium',
      effort: 'low',
      category: 'hygiene',
      title: `Audit & delete ${deadCode.unusedFiles.length} unreachable file(s)`,
      detail: `Top candidate: ${deadCode.unusedFiles[0]?.file ?? ''} (${deadCode.unusedFiles[0]?.confidence ?? 0}% confidence).`,
    });
  }
  if (bloat.heavyPackages.length > 0) {
    const top = bloat.heavyPackages[0];
    recommendations.push({
      priority: 5,
      impact: 'medium',
      effort: 'medium',
      category: 'performance',
      title: `Replace heavy dependency "${top?.name ?? ''}" (~${top?.estimatedGzipKb ?? 0} KB gzip)`,
      detail: `Consider switching to ${top?.alternative ?? 'a lighter modern alternative'}.`,
    });
  }
  if (complexFiles > 0) {
    const top = bloat.hotspots[0];
    recommendations.push({
      priority: 6,
      impact: 'medium',
      effort: 'medium',
      category: 'complexity',
      title: `Refactor top complexity hotspot "${top?.file ?? ''}"`,
      detail: `Cyclomatic complexity ${top?.cyclomaticComplexity ?? 0}, ${top?.lines.code ?? 0} LOC. Split into smaller focused units.`,
    });
  }

  return {
    overall,
    grade: gradeForScore(overall),
    categories,
    recommendations: recommendations.slice(0, 6),
  };
}

/** Collect all normalized issues across analyzers, applying rule overrides. */
export function buildIssuesList(
  graph: GraphReport,
  deadCode: DeadCodeReport,
  bloat: BloatReport,
  security: SecurityReport,
  thresholds: ThresholdConfig,
  ruleOverrides: Record<string, boolean | Severity>,
): Issue[] {
  const issues: Issue[] = [];

  const emit = (issue: Issue): void => {
    const override = ruleOverrides[issue.ruleId];
    if (override === false) return;
    const severity = typeof override === 'string' ? override : issue.severity;
    issues.push({ ...issue, severity });
  };

  for (const cycle of graph.cycles) {
    emit({
      ruleId: 'RP001',
      category: 'architecture',
      severity: cycle.severity,
      title: cycle.isTypeOnly ? 'Type-only circular dependency' : 'Circular dependency detected',
      message: `${cycle.isTypeOnly ? 'Type-only cycle' : 'Runtime cycle'} (${cycle.sccSize} modules): ${cycle.files.join(' -> ')}`,
      file: cycle.files[0],
      line: 1,
      confidence: 100,
      suggestion:
        'Extract shared symbols into a leaf module or invert dependency via an interface.',
    });
  }

  for (const file of deadCode.unusedFiles) {
    emit({
      ruleId: 'RP002',
      category: 'hygiene',
      severity: file.confidence >= 85 ? 'medium' : 'low',
      title: 'Unused file',
      message: `${file.file} appears unreachable (${file.lines} LOC, ${file.confidence}% confidence). ${file.reason}`,
      file: file.file,
      line: 1,
      confidence: file.confidence,
      suggestion:
        'Remove the file if obsolete, or add it to `entrypoints` in repoprobe.config.json.',
    });
  }

  for (const exp of deadCode.unusedExports) {
    emit({
      ruleId: 'RP003',
      category: 'hygiene',
      severity: 'low',
      title: 'Unused export',
      message: `Export "${exp.name}" in ${exp.file}:${exp.line} is unused (${exp.confidence}% confidence). ${exp.reason}`,
      file: exp.file,
      line: exp.line,
      confidence: exp.confidence,
      suggestion: exp.usedInternally
        ? 'Remove the `export` keyword to tighten module encapsulation.'
        : 'Delete the unused symbol or document it as part of a public entrypoint.',
    });
  }

  for (const dep of deadCode.unusedDependencies) {
    emit({
      ruleId: 'RP004',
      category: 'hygiene',
      severity: dep.section === 'dependencies' ? 'medium' : 'low',
      title: 'Unused dependency',
      message: `${dep.ecosystem} package "${dep.name}" (${dep.version}) in ${dep.manifest} appears unused (${dep.confidence}% confidence).`,
      file: dep.manifest,
      line: 1,
      confidence: dep.confidence,
      suggestion: `Remove "${dep.name}" from ${dep.manifest} if no longer required.`,
    });
  }

  for (const spot of bloat.hotspots) {
    if (spot.flags.includes('oversized-lines') || spot.flags.includes('oversized-bytes')) {
      emit({
        ruleId: 'RP005',
        category: 'performance',
        severity: spot.lines.code > thresholds.maxFileLines * 2 ? 'high' : 'medium',
        title: 'Oversized source file',
        message: `${spot.file} is ${spot.lines.code} code lines (${(spot.bytes / 1024).toFixed(1)} KB), exceeding threshold (${thresholds.maxFileLines} LOC / ${(thresholds.maxFileBytes / 1024).toFixed(0)} KB).`,
        file: spot.file,
        line: 1,
        suggestion: 'Decompose into cohesive smaller modules.',
      });
    }
    if (spot.flags.includes('high-complexity')) {
      emit({
        ruleId: 'RP006',
        category: 'complexity',
        severity: spot.cyclomaticComplexity > thresholds.maxComplexity * 2 ? 'high' : 'medium',
        title: 'High cyclomatic complexity',
        message: `${spot.file} has cyclomatic complexity ${spot.cyclomaticComplexity} (threshold ${thresholds.maxComplexity}, max nesting ${spot.maxNestingDepth}).`,
        file: spot.file,
        line: spot.longestFunction?.line ?? 1,
        suggestion: 'Extract branch logic into small pure helper functions or guard clauses.',
      });
    }
  }

  for (const heavy of bloat.heavyPackages) {
    emit({
      ruleId: 'RP007',
      category: 'performance',
      severity: heavy.estimatedGzipKb >= 50 ? 'medium' : 'low',
      title: 'Heavy dependency hotspot',
      message: `"${heavy.name}" adds ~${heavy.estimatedGzipKb} KB gzip. ${heavy.reason}`,
      file: heavy.manifest,
      line: 1,
      suggestion: `Consider replacing with ${heavy.alternative}.`,
    });
  }

  for (const group of bloat.duplicateGroups) {
    emit({
      ruleId: 'RP007',
      category: 'performance',
      severity: 'low',
      title: 'Overlapping dependencies',
      message: `Multiple packages for ${group.purpose}: ${group.packages.join(', ')}.`,
      suggestion: group.recommendation,
    });
  }

  for (const asset of bloat.largeAssets) {
    emit({
      ruleId: 'RP005',
      category: 'performance',
      severity: asset.bytes >= 2 * 1024 * 1024 ? 'high' : 'medium',
      title: 'Large static asset',
      message: `${asset.file} is ${(asset.bytes / (1024 * 1024)).toFixed(2)} MB. ${asset.reason}`,
      file: asset.file,
      line: 1,
    });
  }

  for (const f of security.findings) {
    emit({
      ruleId: f.ruleId,
      category: 'security',
      severity: f.severity,
      title: f.title,
      message: f.message,
      file: f.file,
      line: f.line,
      confidence: f.confidence,
      suggestion: f.fixHint,
    });
  }

  issues.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  return issues;
}

/** Evaluate CI/CD health gate thresholds against a completed scan. */
export function evaluateGate(
  score: HealthScore,
  graph: GraphReport,
  deadCode: DeadCodeReport,
  issues: Issue[],
  thresholds: ThresholdConfig,
): GateResult {
  const violations: GateViolation[] = [];

  if (score.overall < thresholds.minScore) {
    violations.push({
      rule: 'minScore',
      expected: `>= ${thresholds.minScore}`,
      actual: `${score.overall}`,
    });
  }

  if (Number.isFinite(thresholds.maxCycles)) {
    const runtimeCycles = graph.cycles.filter((c) => !c.isTypeOnly).length;
    if (runtimeCycles > thresholds.maxCycles) {
      violations.push({
        rule: 'maxCycles',
        expected: `<= ${thresholds.maxCycles}`,
        actual: `${runtimeCycles}`,
      });
    }
  }

  if (
    thresholds.maxUnusedFiles !== null &&
    deadCode.unusedFiles.length > thresholds.maxUnusedFiles
  ) {
    violations.push({
      rule: 'maxUnusedFiles',
      expected: `<= ${thresholds.maxUnusedFiles}`,
      actual: `${deadCode.unusedFiles.length}`,
    });
  }

  if (
    thresholds.maxUnusedExports !== null &&
    deadCode.unusedExports.length > thresholds.maxUnusedExports
  ) {
    violations.push({
      rule: 'maxUnusedExports',
      expected: `<= ${thresholds.maxUnusedExports}`,
      actual: `${deadCode.unusedExports.length}`,
    });
  }

  if (thresholds.failOn !== 'none') {
    const minRank = SEVERITY_RANK[thresholds.failOn];
    const offending = issues.filter((i) => SEVERITY_RANK[i.severity] >= minRank);
    if (offending.length > 0) {
      violations.push({
        rule: `failOn:${thresholds.failOn}`,
        expected: `0 issues >= ${thresholds.failOn}`,
        actual: `${offending.length} issue(s)`,
      });
    }
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}
