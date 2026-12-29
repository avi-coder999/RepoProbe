# RepoProbe Architecture

RepoProbe is an offline-first, deterministic static analysis engine designed to run fast on Node.js 20+ (and Bun) with zero native C++ dependencies.

## Scan Pipeline

```mermaid
flowchart LR
  A["Target Directory"] --> B["Crawler (.gitignore + symlink safe)"]
  B --> C["Manifest Loader (pkg.json, tsconfig, pyproject, go.mod)"]
  B --> D["Incremental Cache (stat + SHA-256)"]
  D -->|cache miss| E["AST Analyzers (TS/JS, Python, Go)"]
  D -->|cache hit| F["ParsedFile IR"]
  E --> F
  C --> G["Module Resolver"]
  F --> G
  G --> H["Graph Engine (Tarjan SCC)"]
  G --> I["Dead Code Engine (BFS + barrel propagation)"]
  G --> J["Bloat & Hotspot Engine"]
  C --> K["Security Engine (offline advisories + redaction)"]
  H --> L["Scorer & CI Gate"]
  I --> L
  J --> L
  K --> L
  L --> M["Reporters (Terminal, HTML, JSON, SARIF, Pack, DOT/Mermaid)"]
```

## Key Design Choices

### 1. Zero-Native AST Parsing

- **TypeScript & JavaScript** (`src/core/analyzers/typescript.ts`): Uses the official `typescript` compiler API (`ts.createSourceFile`) without instantiating the slow typechecker, delivering exact AST fidelity for ESM, CommonJS `require`, dynamic `import()`, type-only imports/exports, re-exports, JSX/TSX, signatures, JSDoc comments, and cyclomatic complexity.
- **Python** (`src/core/analyzers/python.ts`): Pure-TS comment/string sanitizer + indentation-aware statement parser handling relative/absolute imports, multi-line imports, `__all__`, `__init__.py` re-exports, `def`/`async def`/`class` signatures, docstrings, and `if __name__ == "__main__":`.
- **Go** (`src/core/analyzers/go.ts`): Pure-TS comment/raw-string/rune sanitizer + structural parser extracting `package`, single/grouped imports (including alias, `_`, and `.`), exported uppercase symbols, receiver methods, structs/interfaces, and brace-depth metrics.

### 2. Dependency Graph & Circular Dependency Detection

- `src/core/analyzers/graph.ts` runs **Tarjan's Strongly Connected Components** algorithm in `O(V + E)`.
- Any SCC with size ≥ 2 is reported as a circular dependency cluster.
- Bounded BFS reconstructs the shortest readable cycle path inside each SCC (`a.ts → b.ts → a.ts`).
- Type-only cycles (where every internal edge in the SCC is strictly `import type` / `export type`) are downgraded to `low` severity so teams can prioritize real runtime initialization cycles.
- Computes afferent coupling (`fanIn`), efferent coupling (`fanOut`), Robert C. Martin instability ($I = C_e / (C_a + C_e)$), and transitive blast radius.

### 3. Barrel-Aware Dead Code Detection

- Entrypoints are collected from `package.json` (`main`, `module`, `bin`, `exports`, `types`, `scripts`), Python `[project.scripts]`, Go `package main`, test files, config files, and `repoprobe.config.json`.
- Reachability BFS identifies unreachable files and assigns confidence scores (e.g., 92% for completely unreferenced internal modules; lower for potential framework-loaded files or side-effect scripts).
- Fixed-point propagation follows `export * from`, `export * as ns from`, and named re-exports through barrel files (`index.ts`, `__init__.py`) so re-exported APIs actually consumed downstream are never falsely flagged.

### 4. Scoring Math

Each category starts at 100 and applies a smooth diminishing-returns exponential penalty:

$$\text{score} = \text{round}\left(100 - 100\left(1 - e^{-\text{penalty} / \text{scale}}\right)\right)$$

| Category          | Weight | Inputs                                                                    |
| ----------------- | :----: | ------------------------------------------------------------------------- |
| Architecture      |  25%   | Runtime cycles, type-only cycles, high-coupling hubs, orphans             |
| Dead Code Hygiene |  25%   | Unused file ratio, unused exports, unused dependencies                    |
| Bundle & Bloat    |  20%   | Oversized files, heavy npm packages, duplicates, large assets             |
| Maintainability   |  15%   | High per-function cyclomatic complexity, deep nesting, long functions     |
| Security & Risk   |  15%   | Advisories, deprecated/unpinned deps, secrets, dangerous sinks, lockfiles |

### 5. Incremental Caching

- `src/utils/cache.ts` stores `ParsedFile` IR records keyed by POSIX relative path along with `schemaVersion`, `toolVersion`, `size`, `mtimeMs`, and SHA-256 `hash`.
- On repeat scans, unchanged `(size, mtimeMs)` files skip both disk content hashing and AST parsing. If `mtimeMs` drifted (e.g., git checkout) but SHA-256 matches, parsing is still skipped.
- Writes use a temporary file + atomic `rename`, and corrupted/stale caches silently reset.

### 6. Self-Contained HTML Dashboard & Security

- Tailwind CSS v4 is compiled at build time into `src/reporters/dashboard/compiledCss.ts` and inlined into a single offline HTML file — zero CDN requests, works directly from `file://`.
- Embedded JSON payloads escape `<`, `>`, `&`, `U+2028`, and `U+2029` to prevent `<script>` breakout and XSS.
- All matched secret patterns are redacted before leaving `security.ts`.
