# Adding a New Language Analyzer

This guide shows the minimal boilerplate to add a new language analyzer (for example, Rust) without adding native build dependencies.

## 1. Implement `LanguageAnalyzer`

Create `src/core/analyzers/rust.ts`:

```ts
import type { LanguageAnalyzer, ParsedFile } from './types.js';

export const rustAnalyzer: LanguageAnalyzer = {
  id: 'go', // Extend LanguageId union in src/core/analyzers/types.ts first (e.g. | 'rust')
  displayName: 'Rust',
  extensions: ['.rs'],
  analyze(relativePath: string, content: string): ParsedFile {
    return {
      relativePath,
      language: 'go',
      lines: { total: content.split(/\r?\n/).length, code: 0, comment: 0, blank: 0 },
      imports: [],
      exports: [],
      reExports: [],
      references: [],
      memberAccesses: [],
      functions: [],
      cyclomaticComplexity: 1,
      maxNestingDepth: 0,
      todoCount: 0,
      anyCount: 0,
      isEntrypointHint: /(?:^|\/)(?:main|lib)\.rs$/.test(relativePath),
      isTestFile: relativePath.includes('/tests/'),
    };
  },
};
```

## 2. Register the Analyzer

Add your analyzer to `BUILTIN_ANALYZERS` in `src/core/analyzers/registry.ts`.

## 3. Wire Module Resolution & Manifests

- Add your language's standard-library prefixes to `src/core/data/stdlib.ts`.
- Add a `resolve<Lang>()` method in `src/core/resolver.ts`.
- Optionally parse manifests (e.g., `Cargo.toml`) in `src/core/manifests.ts`.

## 4. Test & Validate

1. Add `tests/unit/<lang>-analyzer.test.ts` testing imports, exports, strings/comments, cycles, and complexity.
2. Add a small fixture project under `examples/sample-<lang>-app/`.
3. Run `npm run check`.
