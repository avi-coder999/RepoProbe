# Known Limitations

RepoProbe favors **speed, zero native dependencies, and offline-first execution**. That comes with deliberate trade-offs documented honestly below, grounded directly in the current implementation under `src/core/`.

---

## 1. Language Analyzer Limits

### JavaScript / TypeScript (`src/core/analyzers/typescript.ts`)

- **What it detects well**: `import`, `import type`, `export`, `export type`, `export * from`, `export { a as b } from`, `export * as ns from`, dynamic `import('literal')`, CommonJS `require('literal')`, `module.exports` / `exports.*`, JSX/TSX files, JSDoc summaries, `any` counts, and per-function cyclomatic complexity via `ts.createSourceFile`.
- **What it can miss**:
  - Dynamic imports/requires with non-literal expressions (e.g., ``import(`./plugins/${name}`)`` or `require(variable)`).
  - Reflection, string-based dispatch, dependency-injection containers, and runtime plugin registries.
  - Framework-specific implicit entrypoints beyond built-in patterns (`pages/`, Next.js App Router `page|layout|route|loading|error|template|not-found`, `middleware`, `instrumentation`, and common `*.config.*` files). Projects using custom conventions may need `entrypoints` configured in `repoprobe.config.json`.
  - Type-level cross-file relationships (RepoProbe uses `ts.createSourceFile`, **not** the full TypeScript typechecker, to stay fast).

### Python (`src/core/analyzers/python.ts`)

- **What it detects well**: `import`, `from ... import`, multi-line parenthesized imports, relative imports (`.`, `..`), `__all__`, `__init__.py` re-exports, top-level `def` / `async def` / `class`, docstrings, and `if __name__ == "__main__":`.
- **What it can miss**:
  - Uses a pure-TS comment/string sanitizer + indentation parser rather than Python's full `ast` module.
  - Runtime imports via `importlib.import_module(...)`, `__import__(...)`, or string paths in `settings.py` (Django `INSTALLED_APPS`, Celery autodiscover, Flask blueprints).
  - Decorated or nested conditional exports inside functions/`if TYPE_CHECKING:` blocks.
  - `pyproject.toml` parsing extracts `[project] dependencies`, `[tool.poetry.dependencies]`, and `[project.scripts]` via targeted regexes rather than a full TOML parser.

### Go (`src/core/analyzers/go.ts`)

- **What it detects well**: `package`, single/grouped `import` declarations (including aliases, blank `_`, and dot `.`), `go.mod` module paths & local `replace` directives, multi-file same-package reachability, `func` / receiver methods / `type struct|interface` / uppercase exported `const`/`var`, and brace nesting depth.
- **What it can miss**:
  - Uses a pure-TS lexer/structural parser rather than `go/ast` or `go list`.
  - Does not evaluate build tags (`//go:build`), `cgo`, or generated files unless excluded via `ignore`.
  - Implicit interface satisfaction cannot be proven without Go type-checking, so exported Go methods receive a reduced unused-export confidence (`−40`) and should be reviewed manually.
  - Grouped `const ( ... )` / `var ( ... )` blocks are not fully enumerated as individual exports (only single-line declarations).

---

## 2. Dead Code & Dependency Confidence Limits

- **Always review before deleting**: High confidence (`84–92%`) means RepoProbe saw no static import path—not a formal proof that code is unreachable at runtime. Public library exports in non-entrypoint subpaths, CLI plugins, or dynamically loaded handlers should be verified before removal or added to `entrypoints`.
- **Unused dependencies (`RP004`)**: Relies on matching declared manifest names to imported module specifiers (plus small alias tables like `pyyaml` → `yaml`, `pillow` → `PIL`, and `package.json` `scripts` text scanning). Transitive peer plugins, Babel/PostCSS presets, or packages loaded only via external YAML configs may need to be ignored manually.
- **No git churn data**: Hotspot scoring uses structural metrics (size, lines, complexity, nesting, fan-in/fan-out) only; it does not read `git log` history.

---

## 3. Security & Advisory Database Limits

- **Static offline snapshot by default**: `src/core/data/advisories.ts` bundles a small curated list of well-known vulnerable/deprecated package ranges (**13 npm, 7 Python, 4 Go** — `24` total entries), and `src/core/data/heavyPackages.ts` covers **19 heavy npm packages** and **7 duplicate package groups**. New CVEs disclosed after a RepoProbe release will **not** be caught in default offline mode.
- **Opt-in online lookup (`--online`)**: Passing `--online` queries the public [OSV.dev](https://osv.dev) batch API with a `5 s` timeout and caps queries to the first `200` declared dependencies. It fails gracefully offline without blocking the scan.
- **Pair with ecosystem auditors**: Always combine RepoProbe with dedicated vulnerability scanners such as `npm audit`, `pip-audit`, `govulncheck`, or GitHub Dependabot.
- **Pattern-based secret & sink checks**:
  - Secret scanning matches 5 high-precision provider/key formats (AWS `AKIA...`, GitHub `ghp_`/`github_pat_`, Stripe `sk_live_`, Slack `xox*`, private key headers) and masks matches before output. It is not a replacement for dedicated entropy/history scanners like Gitleaks or TruffleHog.
  - Dangerous-sink scanning operates line-by-line (skipping quoted strings, line/block comments, test files, and lines >`2,000` characters) and covers common APIs (`eval`, `new Function`, `dangerouslySetInnerHTML`, `subprocess.*shell=True`, `pickle.load(s)`, `yaml.load`, Go `md5`/`sha1.New`). Multi-line dynamic patterns may be missed.

---

## 4. Scale, Filesystem & Threshold Limits

- **File size cap**: Source files larger than `2 MB` are skipped from AST parsing (`skippedOversized` in JSON stats) and treated as asset files to avoid excessive memory usage on generated bundles.
- **Crawl cap**: Default crawler limit is `50,000` files (`maxFiles` in `crawlRepository`).
- **Symlinks**: Symbolic links are **not followed** by default (`followSymlinks: false`) to prevent directory loops and escapes outside the repository root.
- **Default ignored directories/globs**: `node_modules`, `.git`, `dist`, `build`, `out`, `coverage`, `.next`, `.nuxt`, `.venv`, `venv`, `vendor`, `target`, lockfiles, `*.min.*`, `*.bundle.js`, `*.map`, and sensitive files (`.env`, `.env.*` except `.example`/`.sample`/`.template`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `credentials.json`, `.npmrc`).
- **Testing & benchmark scope**: Automated verification currently covers RepoProbe's unit/integration suites, the three fixture repos in `examples/`, and dogfood self-scans of RepoProbe itself. It has **not** yet been benchmarked against large third-party production monorepos (10,000+ files).
