import type { ScanReport } from '../core/types.js';
import type { Severity } from '../utils/config.js';
import { formatBytes } from '../utils/paths.js';
import { bar, createStyler, renderTable, truncate } from '../cli/ui.js';

export interface TerminalReporterOptions {
  verbose?: boolean;
  color?: boolean;
}

function severityBadge(severity: Severity, s: ReturnType<typeof createStyler>): string {
  switch (severity) {
    case 'critical':
      return s.bgRed(' CRIT ');
    case 'high':
      return s.red('HIGH  ');
    case 'medium':
      return s.yellow('MED   ');
    case 'low':
      return s.cyan('LOW   ');
    default:
      return s.dim('INFO  ');
  }
}

/** Render a crisp, color-coded terminal health report. */
export function renderTerminalReport(
  report: ScanReport,
  options: TerminalReporterOptions = {},
): string {
  const s = createStyler(options.color);
  const lines: string[] = [];
  const scoreColor =
    report.score.overall >= 85 ? s.green : report.score.overall >= 65 ? s.yellow : s.red;

  const cacheTotal = report.stats.cacheHits + report.stats.cacheMisses;
  const cacheNote =
    cacheTotal > 0 && report.stats.cacheHits > 0
      ? ` • cache ${Math.round((report.stats.cacheHits / cacheTotal) * 100)}% hit`
      : '';

  lines.push('');
  lines.push(
    `${s.bold(s.cyan('◆ RepoProbe'))} ${s.dim(`v${report.toolVersion}`)}  ${s.dim('—')}  ${s.bold(report.projectName)}`,
  );
  lines.push(
    s.dim(
      `${report.stats.totalFiles} files • ${report.stats.codeLines.toLocaleString()} code lines • ${formatBytes(report.stats.totalBytes)} • ${report.stats.durationMs} ms${cacheNote}`,
    ),
  );
  lines.push('');

  // Overall Health Score Header
  const gradeLabel = scoreColor(s.bold(`${report.score.overall}/100  ${report.score.grade}`));
  lines.push(`  Health Score   ${gradeLabel}   ${bar(report.score.overall, 28, s)}`);
  lines.push('');

  // Category Breakdown
  for (const cat of report.score.categories) {
    const label = cat.label.padEnd(20);
    const scoreStr = String(cat.score).padStart(3);
    const dedStr = (cat.deduction > 0 ? `-${cat.deduction}` : ' 0').padStart(4);
    const wtStr = `${Math.round(cat.weight * 100)}%`.padStart(3);
    const coloredScore =
      cat.score >= 85 ? s.green(scoreStr) : cat.score >= 65 ? s.yellow(scoreStr) : s.red(scoreStr);
    lines.push(
      `  ${s.dim(label)} ${coloredScore}  ${bar(cat.score, 20, s)}  ${s.dim(`${dedStr} pts, ${wtStr} wt`)}  ${s.dim(cat.summary)}`,
    );
  }
  const weightedSum = report.score.categories
    .map((c) => `${c.weightedContribution.toFixed(1)}`)
    .join(' + ');
  lines.push(s.dim(`  Weighted sum: ${weightedSum} → ${report.score.overall}/100`));
  lines.push('');

  // Languages
  if (report.languages.length > 0) {
    const langChips = report.languages
      .map((l) => `${s.bold(l.language)} ${s.dim(`${l.percentage}% (${l.files})`)}`)
      .join('   ');
    lines.push(`  ${s.dim('Languages:')} ${langChips}`);
    lines.push('');
  }

  // Circular Dependencies
  const runtimeCycles = report.graph.cycles.filter((c) => !c.isTypeOnly);
  lines.push(
    `${s.bold('Circular Dependencies')} ${report.graph.cycles.length === 0 ? s.green('✓ none') : s.red(`(${runtimeCycles.length} runtime, ${report.graph.cycles.length - runtimeCycles.length} type-only)`)}`,
  );
  if (report.graph.cycles.length > 0) {
    const limit = options.verbose ? report.graph.cycles.length : 5;
    for (const cycle of report.graph.cycles.slice(0, limit)) {
      const tag = cycle.isTypeOnly ? s.indigo('[type]') : s.red('[run ]');
      lines.push(`  ${tag} ${cycle.files.join(s.dim(' → '))}`);
    }
    if (report.graph.cycles.length > limit) {
      lines.push(
        s.dim(`  ... +${report.graph.cycles.length - limit} more (use --verbose or --format html)`),
      );
    }
  }
  lines.push('');

  // Dead Code
  const dcTotal =
    report.deadCode.unusedFiles.length +
    report.deadCode.unusedExports.length +
    report.deadCode.unusedDependencies.length;
  lines.push(
    `${s.bold('Dead Code & Unused Symbols')} ${dcTotal === 0 ? s.green('✓ clean') : s.yellow(`(${report.deadCode.unusedFiles.length} files, ${report.deadCode.unusedExports.length} exports, ${report.deadCode.unusedDependencies.length} deps)`)}`,
  );
  if (report.deadCode.unusedFiles.length > 0) {
    const limit = options.verbose ? report.deadCode.unusedFiles.length : 5;
    lines.push(s.dim('  Unused files:'));
    for (const f of report.deadCode.unusedFiles.slice(0, limit)) {
      lines.push(`    ${s.yellow('•')} ${f.file} ${s.dim(`(${f.lines}L, ${f.confidence}% conf)`)}`);
    }
    if (report.deadCode.unusedFiles.length > limit) {
      lines.push(s.dim(`    ... +${report.deadCode.unusedFiles.length - limit} more`));
    }
  }
  if (report.deadCode.unusedDependencies.length > 0) {
    lines.push(s.dim('  Unused dependencies:'));
    const limit = options.verbose ? report.deadCode.unusedDependencies.length : 6;
    for (const dep of report.deadCode.unusedDependencies.slice(0, limit)) {
      lines.push(
        `    ${s.yellow('•')} ${dep.name} ${s.dim(`(${dep.ecosystem} ${dep.section}, ${dep.confidence}% conf)`)}`,
      );
    }
  }
  if (report.deadCode.unusedExports.length > 0) {
    lines.push(s.dim('  Unused exports:'));
    const limit = options.verbose ? report.deadCode.unusedExports.length : 6;
    for (const exp of report.deadCode.unusedExports.slice(0, limit)) {
      lines.push(
        `    ${s.cyan('•')} ${exp.file}:${exp.line} ${s.bold(exp.name)} ${s.dim(`(${exp.kind}, ${exp.confidence}% conf)`)}`,
      );
    }
    if (report.deadCode.unusedExports.length > limit) {
      lines.push(s.dim(`    ... +${report.deadCode.unusedExports.length - limit} more`));
    }
  }
  lines.push('');

  // Bloat & Hotspots Table
  const topHotspots = report.bloat.hotspots
    .filter((h) => h.hotspotScore >= 30 || options.verbose)
    .slice(0, options.verbose ? 15 : 6);
  lines.push(`${s.bold('Bloat & Complexity Hotspots')}`);
  if (topHotspots.length > 0) {
    lines.push(
      renderTable(
        ['File', 'LOC', 'Size', 'CC', 'In/Out', 'Score'],
        topHotspots.map((h) => [
          truncate(h.file, 44),
          String(h.lines.code),
          formatBytes(h.bytes),
          String(h.cyclomaticComplexity),
          `${h.fanIn}/${h.fanOut}`,
          h.hotspotScore >= 70
            ? s.red(String(h.hotspotScore))
            : h.hotspotScore >= 45
              ? s.yellow(String(h.hotspotScore))
              : s.green(String(h.hotspotScore)),
        ]),
        s,
      ),
    );
  } else {
    lines.push(`  ${s.green('✓')} No major complexity or bloat hotspots found.`);
  }
  if (report.bloat.heavyPackages.length > 0) {
    lines.push(s.dim('  Heavy packages:'));
    for (const pkg of report.bloat.heavyPackages.slice(0, 5)) {
      lines.push(
        `    ${s.yellow('▲')} ${s.bold(pkg.name)} ${s.dim(`~${pkg.estimatedGzipKb} KB gzip → consider ${pkg.alternative}`)}`,
      );
    }
  }
  if (report.bloat.duplicateGroups.length > 0) {
    for (const g of report.bloat.duplicateGroups) {
      lines.push(`    ${s.yellow('≈')} Overlapping ${g.purpose}: ${s.bold(g.packages.join(', '))}`);
    }
  }
  lines.push('');

  // Security & Risk
  lines.push(
    `${s.bold('Security & Risk')} ${report.security.findings.length === 0 ? s.green('✓ no offline findings') : s.red(`(${report.security.findings.length} finding(s))`)}`,
  );
  if (report.security.findings.length > 0) {
    const limit = options.verbose ? report.security.findings.length : 8;
    for (const f of report.security.findings.slice(0, limit)) {
      const loc = f.file ? s.dim(` (${f.file}${f.line ? `:${f.line}` : ''})`) : '';
      lines.push(`  ${severityBadge(f.severity, s)} ${f.title}${loc}`);
      if (f.fixHint && options.verbose) {
        lines.push(s.dim(`         Fix: ${f.fixHint}`));
      }
    }
    if (report.security.findings.length > limit) {
      lines.push(s.dim(`  ... +${report.security.findings.length - limit} more`));
    }
  }
  lines.push('');

  // Top Recommendations
  if (report.score.recommendations.length > 0) {
    lines.push(s.bold('Top Recommended Actions'));
    report.score.recommendations.slice(0, 4).forEach((rec, idx) => {
      lines.push(`  ${s.cyan(`${idx + 1}.`)} ${s.bold(rec.title)}`);
      lines.push(`     ${s.dim(rec.detail)}`);
    });
    lines.push('');
  }

  // CI Gate Status
  if (!report.gate.passed) {
    lines.push(s.red(s.bold('✖ CI Health Gate Failed')));
    for (const v of report.gate.violations) {
      lines.push(`  ${s.red('•')} ${v.rule}: expected ${v.expected}, got ${s.bold(v.actual)}`);
    }
    lines.push('');
  }

  lines.push(
    s.dim(
      'Tip: Run `repoprobe --html` for the interactive graph dashboard, or `repoprobe --pack` for AI context.',
    ),
  );
  lines.push('');

  return lines.join('\n');
}
