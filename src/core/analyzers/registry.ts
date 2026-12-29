import { getExt } from '../../utils/paths.js';
import { goAnalyzer } from './go.js';
import type { LanguageAnalyzer } from './types.js';
import { javascriptAnalyzer, typescriptAnalyzer } from './typescript.js';
import { pythonAnalyzer } from './python.js';

const BUILTIN_ANALYZERS: readonly LanguageAnalyzer[] = [
  typescriptAnalyzer,
  javascriptAnalyzer,
  pythonAnalyzer,
  goAnalyzer,
];

/** Registry mapping file extensions to LanguageAnalyzer implementations. */
export class AnalyzerRegistry {
  private readonly byExt = new Map<string, LanguageAnalyzer>();
  private readonly list: LanguageAnalyzer[] = [];

  constructor(analyzers: readonly LanguageAnalyzer[] = BUILTIN_ANALYZERS) {
    for (const analyzer of analyzers) {
      this.register(analyzer);
    }
  }

  register(analyzer: LanguageAnalyzer): void {
    this.list.push(analyzer);
    for (const ext of analyzer.extensions) {
      this.byExt.set(ext.toLowerCase(), analyzer);
    }
  }

  getForFile(relativePath: string): LanguageAnalyzer | null {
    return this.byExt.get(getExt(relativePath)) ?? null;
  }

  getAll(): readonly LanguageAnalyzer[] {
    return this.list;
  }
}

export const defaultRegistry = new AnalyzerRegistry();
