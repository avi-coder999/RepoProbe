export type LanguageId = 'typescript' | 'javascript' | 'python' | 'go';

export type ImportKind = 'static' | 'dynamic' | 'type-only' | 're-export' | 'require';

export interface ImportedSpecifier {
  importedName: string; // e.g. 'foo', 'default', '*'
  localName: string; // local alias inside importing file
  isTypeOnly: boolean;
}

export interface ParsedImport {
  source: string;
  kind: ImportKind;
  line: number;
  isTypeOnly: boolean;
  isSideEffect: boolean;
  specifiers: ImportedSpecifier[];
}

export type ExportKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'variable'
  | 'const'
  | 'struct'
  | 'default'
  | 'method'
  | 're-export';

export interface ParsedExport {
  name: string; // exported symbol name ('default' for default exports)
  localName: string; // name in declaring scope
  kind: ExportKind;
  line: number;
  isTypeOnly: boolean;
  isDefault: boolean;
  signature: string;
  doc?: string;
}

export interface ParsedReExport {
  source: string;
  line: number;
  exportAll: boolean;
  isTypeOnly: boolean;
  namespaceAlias?: string; // for `export * as ns from './x'`
  specifiers: Array<{ exportedName: string; localName: string; isTypeOnly: boolean }>;
}

export interface FunctionMetric {
  name: string;
  line: number;
  endLine: number;
  lines: number;
  complexity: number;
  params: number;
}

export interface CodeLineCounts {
  total: number;
  code: number;
  comment: number;
  blank: number;
}

export interface ParsedFile {
  relativePath: string;
  language: LanguageId;
  lines: CodeLineCounts;
  imports: ParsedImport[];
  exports: ParsedExport[];
  reExports: ParsedReExport[];
  /** Identifiers referenced within this file body (for local/namespace usage checks). */
  references: string[];
  /** Member accesses like `ns.foo` recorded as `"ns.foo"`. */
  memberAccesses: string[];
  /** Top-level declared names (used to tell if an export is also used internally). */
  functions: FunctionMetric[];
  cyclomaticComplexity: number;
  maxNestingDepth: number;
  todoCount: number;
  anyCount: number;
  isEntrypointHint: boolean;
  isTestFile: boolean;
  packageName?: string; // Go package name
}

export interface LanguageAnalyzer {
  readonly id: LanguageId;
  readonly displayName: string;
  readonly extensions: readonly string[];
  analyze(relativePath: string, content: string): ParsedFile;
}
