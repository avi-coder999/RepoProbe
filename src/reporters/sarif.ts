import { createHash } from 'node:crypto';
import type { Issue, ScanReport } from '../core/types.js';
import type { Severity } from '../utils/config.js';

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  helpUri: string;
  defaultConfiguration: { level: 'error' | 'warning' | 'note' };
  properties: { tags: string[]; precision: string };
}

const RULES_HELP_URI =
  'https://github.com/YOUR_USERNAME/repoprobe/blob/main/docs/cli-reference.md#rules';

const SARIF_RULES: SarifRule[] = [
  {
    id: 'RP001',
    name: 'CircularDependency',
    shortDescription: { text: 'Circular dependency between modules' },
    fullDescription: {
      text: 'Modules form a dependency cycle, which increases coupling, hurts tree-shaking, and can cause runtime initialization bugs.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['architecture', 'maintainability'], precision: 'high' },
  },
  {
    id: 'RP002',
    name: 'UnusedFile',
    shortDescription: { text: 'Unreachable / unused source file' },
    fullDescription: {
      text: 'Source file is not reachable from any detected entrypoint or test file.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['dead-code', 'hygiene'], precision: 'medium' },
  },
  {
    id: 'RP003',
    name: 'UnusedExport',
    shortDescription: { text: 'Exported symbol with no detected external consumer' },
    fullDescription: {
      text: 'An exported symbol is never imported by another scanned module.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'note' },
    properties: { tags: ['dead-code', 'hygiene'], precision: 'medium' },
  },
  {
    id: 'RP004',
    name: 'UnusedDependency',
    shortDescription: { text: 'Declared package dependency appears unused' },
    fullDescription: {
      text: 'A package declared in package.json, requirements.txt, pyproject.toml, or go.mod is not imported by any scanned file.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['dependencies', 'hygiene'], precision: 'medium' },
  },
  {
    id: 'RP005',
    name: 'BloatHotspot',
    shortDescription: { text: 'Oversized source file or large static asset' },
    fullDescription: {
      text: 'A file exceeds recommended line or byte size thresholds, negatively impacting maintainability or bundle size.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['performance', 'bloat'], precision: 'high' },
  },
  {
    id: 'RP006',
    name: 'HighComplexity',
    shortDescription: { text: 'High cyclomatic complexity' },
    fullDescription: {
      text: 'A source file exceeds the cyclomatic complexity threshold, making it harder to test and safely modify.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['complexity', 'maintainability'], precision: 'high' },
  },
  {
    id: 'RP007',
    name: 'HeavyOrDuplicateDependency',
    shortDescription: { text: 'Heavy or overlapping dependency' },
    fullDescription: {
      text: 'A dependency adds significant bundle footprint or duplicates another installed package serving the same purpose.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'note' },
    properties: { tags: ['performance', 'bundle'], precision: 'medium' },
  },
  {
    id: 'RP008',
    name: 'DependencySecurityRisk',
    shortDescription: { text: 'Vulnerable, deprecated, or unpinned dependency' },
    fullDescription: {
      text: 'A declared dependency matches an offline security/deprecation advisory or uses an unsafe version specifier.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['security', 'dependencies'], precision: 'high' },
  },
  {
    id: 'RP009',
    name: 'SecurityPattern',
    shortDescription: { text: 'Potential secret or dangerous code sink' },
    fullDescription: {
      text: 'Detected a potential hardcoded credential, committed key file, or dangerous runtime API pattern.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['security'], precision: 'high' },
  },
  {
    id: 'RP010',
    name: 'SecurityHygiene',
    shortDescription: { text: 'Repository security or reproducibility hygiene issue' },
    fullDescription: {
      text: 'Missing lockfile or end-of-life runtime engine constraint.',
    },
    helpUri: RULES_HELP_URI,
    defaultConfiguration: { level: 'note' },
    properties: { tags: ['security', 'hygiene'], precision: 'high' },
  },
];

function severityToSarifLevel(severity: Severity): 'error' | 'warning' | 'note' {
  if (severity === 'critical' || severity === 'high') return 'error';
  if (severity === 'medium') return 'warning';
  return 'note';
}

function fingerprintIssue(issue: Issue): string {
  return createHash('sha256')
    .update(`${issue.ruleId}:${issue.file ?? ''}:${issue.line ?? 0}:${issue.title}`)
    .digest('hex')
    .slice(0, 24);
}

/** Generate a GitHub Code Scanning–compatible SARIF v2.1.0 report. */
export function renderSarifReport(report: ScanReport): string {
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'RepoProbe',
            version: report.toolVersion,
            informationUri: 'https://github.com/YOUR_USERNAME/repoprobe',
            rules: SARIF_RULES,
          },
        },
        properties: {
          healthScore: report.score.overall,
          grade: report.score.grade,
          projectName: report.projectName,
        },
        results: report.issues.map((issue) => ({
          ruleId: issue.ruleId,
          level: severityToSarifLevel(issue.severity),
          message: {
            text: issue.suggestion
              ? `${issue.message} Suggestion: ${issue.suggestion}`
              : issue.message,
          },
          locations: issue.file
            ? [
                {
                  physicalLocation: {
                    artifactLocation: {
                      uri: issue.file.replace(/\\/g, '/'),
                      uriBaseId: '%SRCROOT%',
                    },
                    region: {
                      startLine: Math.max(1, issue.line ?? 1),
                    },
                  },
                },
              ]
            : undefined,
          partialFingerprints: {
            primaryLocationLineHash: fingerprintIssue(issue),
          },
          properties: {
            category: issue.category,
            severity: issue.severity,
            confidence: issue.confidence,
          },
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}
