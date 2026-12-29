export { scanRepository, type ScanOptions, type ScanProgressEvent } from './core/scanner.js';
export { AnalyzerRegistry, defaultRegistry } from './core/analyzers/registry.js';
export { typescriptAnalyzer, javascriptAnalyzer } from './core/analyzers/typescript.js';
export { pythonAnalyzer } from './core/analyzers/python.js';
export { goAnalyzer } from './core/analyzers/go.js';
export {
  calculateHealthScore,
  buildIssuesList,
  evaluateGate,
  gradeForScore,
} from './core/scorer.js';
export {
  loadConfig,
  DEFAULT_CONFIG,
  ConfigError,
  type RepoProbeConfig,
  type Severity,
} from './utils/config.js';
export { getVersion } from './utils/version.js';
export * from './reporters/index.js';
export type * from './core/types.js';
export type {
  LanguageAnalyzer,
  LanguageId,
  ParsedFile,
  ParsedImport,
  ParsedExport,
  ParsedReExport,
  FunctionMetric,
} from './core/analyzers/types.js';
