import type { Severity } from '../utils/config.js';
import type { LanguageId, ParsedExport, CodeLineCounts } from './analyzers/types.js';

export type IssueCategory = 'architecture' | 'hygiene' | 'performance' | 'complexity' | 'security';

export interface Issue {
  ruleId: string;
  category: IssueCategory;
  severity: Severity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  confidence?: number;
  suggestion?: string;
}

export interface DependencyEdge {
  from: string;
  to: string;
  kind: 'static' | 'dynamic' | 'type-only' | 're-export' | 'require';
  line: number;
  isCircular: boolean;
}

export interface CircularDependency {
  id: string;
  files: string[]; // ordered cycle chain ending with starting node repeated
  isTypeOnly: boolean;
  severity: Severity;
  sccSize: number;
}

export interface GraphNode {
  id: string;
  label: string;
  directory: string;
  language: LanguageId;
  bytes: number;
  lines: number;
  fanIn: number;
  fanOut: number;
  instability: number;
  blastRadius: number;
  complexity: number;
  hotspotScore: number;
  inCycle: boolean;
  isDead: boolean;
  isEntrypoint: boolean;
  isTest: boolean;
  exportsCount: number;
}

export interface GraphReport {
  nodes: GraphNode[];
  edges: DependencyEdge[];
  cycles: CircularDependency[];
  hubs: Array<{ file: string; fanIn: number; fanOut: number; blastRadius: number }>;
  orphanCount: number;
}

export interface UnusedFile {
  file: string;
  language: LanguageId;
  bytes: number;
  lines: number;
  confidence: number;
  reason: string;
}

export interface UnusedExport {
  file: string;
  name: string;
  kind: string;
  line: number;
  isTypeOnly: boolean;
  usedInternally: boolean;
  confidence: number;
  reason: string;
}

export interface UnusedDependency {
  name: string;
  manifest: string;
  ecosystem: 'npm' | 'python' | 'go';
  section:
    'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies' | 'require';
  version: string;
  confidence: number;
  reason: string;
}

export interface DeadCodeReport {
  entrypoints: string[];
  unusedFiles: UnusedFile[];
  unusedExports: UnusedExport[];
  unusedDependencies: UnusedDependency[];
}

export interface FileHotspot {
  file: string;
  language: LanguageId;
  bytes: number;
  lines: CodeLineCounts;
  cyclomaticComplexity: number;
  maxNestingDepth: number;
  longestFunction: { name: string; line: number; lines: number } | null;
  fanIn: number;
  fanOut: number;
  hotspotScore: number;
  flags: string[];
}

export interface HeavyPackageFinding {
  name: string;
  version: string;
  manifest: string;
  estimatedGzipKb: number;
  alternative: string;
  reason: string;
}

export interface DuplicateDependencyGroup {
  purpose: string;
  packages: string[];
  recommendation: string;
}

export interface AssetBloatFinding {
  file: string;
  bytes: number;
  reason: string;
}

export interface BloatReport {
  hotspots: FileHotspot[];
  heavyPackages: HeavyPackageFinding[];
  duplicateGroups: DuplicateDependencyGroup[];
  largeAssets: AssetBloatFinding[];
  totalSourceBytes: number;
  totalAssetBytes: number;
}

export interface SecurityFinding {
  ruleId: string;
  kind: 'advisory' | 'deprecated' | 'specifier' | 'secret' | 'sink' | 'hygiene';
  severity: Severity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  packageName?: string;
  version?: string;
  advisoryId?: string;
  fixHint?: string;
  confidence: number;
}

export interface SecurityReport {
  findings: SecurityFinding[];
  onlineAuditUsed: boolean;
  lockfilesFound: string[];
  ecosystemsDetected: Array<'npm' | 'python' | 'go'>;
}

export interface CategoryScore {
  name: IssueCategory;
  label: string;
  score: number;
  weight: number;
  rawPenalty: number;
  scale: number;
  deduction: number;
  weightedContribution: number;
  summary: string;
}

export interface Recommendation {
  priority: number;
  impact: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  category: IssueCategory;
  title: string;
  detail: string;
  command?: string;
}

export interface HealthScore {
  overall: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  categories: CategoryScore[];
  recommendations: Recommendation[];
}

export interface LanguageSummary {
  language: LanguageId;
  files: number;
  codeLines: number;
  totalLines: number;
  bytes: number;
  percentage: number;
}

export interface FileSummaryForPack {
  relativePath: string;
  language: LanguageId;
  lines: number;
  bytes: number;
  fanIn: number;
  fanOut: number;
  isEntrypoint: boolean;
  isTest: boolean;
  exports: ParsedExport[];
  imports: string[];
}

export interface GateViolation {
  rule: string;
  expected: string;
  actual: string;
}

export interface GateResult {
  passed: boolean;
  violations: GateViolation[];
}

export interface ScanStats {
  totalFiles: number;
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  totalBytes: number;
  todoCount: number;
  durationMs: number;
  cacheHits: number;
  cacheMisses: number;
  skippedBinary: number;
  skippedIgnored: number;
  skippedOversized: number;
  skippedSensitiveFiles: string[];
}

export interface ScanReport {
  schemaVersion: '1.0.0';
  toolVersion: string;
  generatedAt: string;
  rootDir: string;
  projectName: string;
  configSource: string | null;
  stats: ScanStats;
  languages: LanguageSummary[];
  score: HealthScore;
  graph: GraphReport;
  deadCode: DeadCodeReport;
  bloat: BloatReport;
  security: SecurityReport;
  issues: Issue[];
  gate: GateResult;
  /** Compact metadata used by the AI Context Packer without re-scanning disk. */
  packFiles: FileSummaryForPack[];
}
