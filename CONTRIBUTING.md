# Contributing to RepoProbe

Thank you for helping make RepoProbe faster, more accurate, and useful for every developer!

## Local Setup

Requirements:

- **Node.js 20+** (tested on 20, 22, 24+) — Bun is also supported
- **npm 10+**

```bash
git clone https://github.com/YOUR_USERNAME/repoprobe.git
cd repoprobe
npm install
npm run build
npm test
```

## Everyday Commands

| Command                | Purpose                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| `npm run dev`          | Watch-mode bundle build (`tsup --watch`)                                |
| `npm run build`        | Compile Tailwind dashboard CSS + bundle `dist/index.js` & `dist/cli.js` |
| `npm run build:css`    | Rebuild `src/reporters/dashboard/compiledCss.ts`                        |
| `npm run typecheck`    | Strict TypeScript check (`tsc --noEmit`)                                |
| `npm run lint`         | ESLint checks across `src/`, `tests/`, and `scripts/`                   |
| `npm run format:check` | Prettier formatting check                                               |
| `npm test`             | Run unit + integration tests with Vitest                                |
| `npm run check`        | Full CI gate (format, lint, typecheck, build, test)                     |

Try your local build against any fixture repository:

```bash
node dist/cli.js scan examples/sample-ts-app --no-cache
node dist/cli.js scan examples/sample-python-app --no-cache
node dist/cli.js scan examples/sample-go-app --no-cache
```

## Architecture Overview

RepoProbe follows a clean, offline-first static analysis pipeline:

```text
src/
├── cli/               # Zero-dep arg parser, ANSI UI helpers, subcommands (scan, graph, pack, init)
├── core/
│   ├── crawler.ts     # .gitignore-aware file crawler with symlink & binary guards
│   ├── manifests.ts   # package.json, tsconfig.json, pyproject.toml, requirements.txt, go.mod
│   ├── resolver.ts    # Internal / external / builtin import resolution across languages
│   ├── analyzers/
│   │   ├── types.ts   # LanguageAnalyzer contract and shared ParsedFile IR
│   │   ├── registry.ts# Extension -> LanguageAnalyzer registry
│   │   ├── typescript.ts # TypeScript compiler API AST parser (TS/JS/JSX/TSX)
│   │   ├── python.ts  # Pure-TS tokenizer & structural parser for Python
│   │   ├── go.ts      # Pure-TS lexer & structural parser for Go
│   │   ├── graph.ts   # Tarjan SCC cycle detection, coupling, blast radius, hubs
│   │   ├── deadCode.ts# Entrypoint BFS, barrel-aware export propagation, unused deps
│   │   ├── bloat.ts   # File/function complexity hotspots, heavy/duplicate deps, assets
│   │   └── security.ts# Offline advisories, sink patterns, redacted secrets, optional OSV
│   ├── data/          # Curated stdlib sets, heavy packages, offline advisories
│   ├── scorer.ts      # Weighted 0–100 score, A+..F grade, recommendations, CI gate
│   └── scanner.ts     # Orchestrates crawl -> cache -> parse -> resolve -> analyze -> score
├── reporters/
│   ├── dashboard/     # Tailwind CSS source, compiledCss.ts, template.ts, Canvas client.ts
│   ├── terminal.ts    # Color-coded CLI report
│   ├── html.ts        # Single-file offline interactive HTML dashboard
│   ├── json.ts        # Versioned JSON schema
│   ├── sarif.ts       # GitHub Code Scanning SARIF v2.1.0
│   ├── pack.ts        # Token-optimized Markdown/XML AI context packer
│   └── graph.ts       # Graphviz DOT, Mermaid, JSON, terminal exporters
└── utils/             # Glob/gitignore matcher, semver, config loader, cache, logger, paths
```

## How to Add a New Language Analyzer

RepoProbe is built around the `LanguageAnalyzer` plugin interface in `src/core/analyzers/types.ts`. Adding a new language (for example, **Rust** or **Ruby**) requires zero native addons:

1. **Create `src/core/analyzers/<lang>.ts`**:
   Implement the `LanguageAnalyzer` interface:
   - `id`, `displayName`, `extensions`
   - `analyze(relativePath, content): ParsedFile` — extract imports, exports (with compact signatures & docs), re-exports, references, member accesses, function metrics, cyclomatic complexity, nesting depth, line counts, and entrypoint/test hints.
   - Prefer pure-TS lexing/AST parsing (avoid native `node-gyp` addons so Windows, Linux, macOS, and Bun installs stay zero-friction).
2. **Register it in `src/core/analyzers/registry.ts`**:
   Add your analyzer to `BUILTIN_ANALYZERS`.
3. **Add import resolution in `src/core/resolver.ts`** (and stdlib data in `src/core/data/stdlib.ts`):
   Map local imports to repository file paths, standard-library imports to `builtin`, and third-party packages to `external`.
4. **Add manifest parsing** (optional) in `src/core/manifests.ts` (e.g., `Cargo.toml` for Rust) so unused-dependency and advisory checks work automatically.
5. **Add unit tests + a sample fixture**:
   - Add `tests/unit/<lang>-analyzer.test.ts` verifying imports, exports, comments/strings handling, cycles, and complexity.
   - Add a minimal fixture under `examples/sample-<lang>-app/`.
6. **Run `npm run check`** and open a PR!

See [`docs/adding-a-language.md`](docs/adding-a-language.md) for a ready-to-use TypeScript starter template.

## Pull Request Guidelines

- Keep PRs focused and include unit or integration tests for behavior changes.
- Do not introduce unnecessary runtime dependencies (RepoProbe strives to stay lean and instant-start).
- Never commit raw secrets (even fake tokens shaped like live provider keys should be avoided in fixtures; use `repoprobe-ignore` only where a redaction test requires a synthetic pattern).
- Update `README.md` or `docs/` whenever CLI flags, config fields, or report schemas change.
