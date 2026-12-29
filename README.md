<div align="center">

# ◆ RepoProbe

**One zero-config command to diagnose any codebase — dead code, circular dependencies, bloat hotspots, security risks, and AI-ready context packs.**

[![CI](https://github.com/avi-coder999/RepoProbe/actions/workflows/ci.yml/badge.svg)](https://github.com/avi-coder999/RepoProbe/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/repoprobe.svg?color=06b6d4)](https://www.npmjs.com/package/repoprobe)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-38bdf8.svg)](./CONTRIBUTING.md)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933.svg)](./package.json)

<br />

![RepoProbe live terminal scan output on examples/sample-ts-app](./docs/assets/terminal-demo.svg)

</div>

<details>
<summary>View exact raw terminal output (copy-paste / screen-reader friendly)</summary>

```text
$ npx repoprobe scan examples/sample-ts-app --no-cache

◆ RepoProbe v1.0.0  —  sample-ts-app
8 files • 75 code lines • 2.6 KB • 72 ms

  Health Score   66/100  D   ██████████████████░░░░░░░░░░

  Architecture          74  ███████████████░░░░░   -26 pts, 25% wt  1 runtime cycle(s), 1 type-only cycle(s).
  Dead Code Hygiene     50  ██████████░░░░░░░░░░   -50 pts, 25% wt  1 unused file(s), 4 unused export(s), 2 unused dep(s).
  Bundle & Bloat        68  ██████████████░░░░░░   -32 pts, 20% wt  0 oversized file(s), 5 heavy package(s), 0 large asset(s).
  Maintainability      100  ████████████████████     0 pts, 15% wt  0 file(s) exceed complexity 20.
  Security & Risk       43  █████████░░░░░░░░░░░   -57 pts, 15% wt  6 finding(s) across dependencies and source.
  Weighted sum: 18.5 + 12.5 + 13.6 + 15.0 + 6.5 → 66/100

  Languages: typescript 100% (8)

Circular Dependencies (1 runtime, 1 type-only)
  [run ] src/services/auth.ts → src/services/billing.ts → src/services/auth.ts
  [type] src/models/team.ts → src/models/user.ts → src/models/team.ts

Dead Code & Unused Symbols (1 files, 4 exports, 2 deps)
  Unused files:
    • src/legacy/oldFormatter.ts (6L, 92% conf)
  Unused dependencies:
    • node-fetch (npm dependencies, 88% conf)
    • uuid (npm dependencies, 88% conf)
  Unused exports:
    • src/services/billing.ts:26 syncExternalLedger (function, 84% conf)
    • src/utils/pricing.ts:18 calculateLegacyDiscount (function, 84% conf)
    • src/services/auth.ts:3 Session (interface, 70% conf)
    • src/services/billing.ts:6 Invoice (interface, 70% conf)

Bloat & Complexity Hotspots
  ✓ No major complexity or bloat hotspots found.
  Heavy packages:
    ▲ moment ~72 KB gzip → consider dayjs (2 KB) or date-fns (tree-shakable) or native Intl/Temporal
    ▲ lodash ~25 KB gzip → consider native ES2022+ array/object helpers or lodash-es (tree-shakable)
    ▲ node-fetch ~14 KB gzip → consider native global fetch() built into Node.js 18+
    ▲ axios ~13 KB gzip → consider native fetch() or ky (~3 KB) if interceptors/retries are needed
    ▲ uuid ~4 KB gzip → consider crypto.randomUUID() built into Node.js & modern browsers
    ≈ Overlapping HTTP clients: axios, node-fetch

Security & Risk (6 finding(s))
  HIGH   Command injection / prototype pollution in lodash <4.17.21 (package.json)
  HIGH   Dynamic code execution via eval() (src/legacy/oldFormatter.ts:8)
  MED    XSRF token exposure in axios <1.6.0 (package.json)
  LOW    Package "moment" is in legacy maintenance mode (package.json)
  LOW    Outdated Node.js engine target (>=16.0.0) (package.json)
  LOW    Missing JavaScript/Node.js lockfile (package.json)

Top Recommended Actions
  1. Resolve 2 critical/high security finding(s)
     Rotate any flagged credentials, remove committed secrets, and patch affected dependencies first.
  2. Break 1 runtime circular dependency
     Start with src/services/auth.ts → src/services/billing.ts → src/services/auth.ts by extracting shared types/helpers into a lower-level module.
  3. Remove 2 unused dependencies
     Candidates include: node-fetch, uuid. Pruning cuts install time, attack surface, and bundle size.
  4. Audit & delete 1 unreachable file(s)
     Top candidate: src/legacy/oldFormatter.ts (92% confidence).

Tip: Run `repoprobe --html` for the interactive graph dashboard, or `repoprobe --pack` for AI context.
```

</details>

---

## Quick Start

Zero config files. Zero native build tools. Works instantly on **JavaScript/TypeScript**, **Python**, and **Go** projects.

```bash
# 1. Instant terminal health report + 0–100 score
npx repoprobe .

# 2. Generate a single-file, offline interactive HTML dashboard
npx repoprobe . --html --open

# 3. Pack token-optimized Markdown or XML context for any LLM
npx repoprobe --pack --max-tokens 12000 -o context.md
```

---

## What Leaves Your Machine? Nothing.

RepoProbe runs **100% locally and offline by default**:

- **Zero network calls** during standard `scan`, `graph`, `pack`, or `init` runs (unless you explicitly pass `--online` to query public OSV.dev package advisories).
- **Zero code execution**: target repositories are parsed statically; your project code is never imported or executed.
- **Secret-safe `--pack` & redaction**: sensitive files (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `credentials.json`, `.npmrc`, `*.p12`, `*.pfx`) are excluded from AI context packs, and matched secret tokens in security findings are redacted.
- **Portable reports**: exported HTML and JSON reports strip local machine paths (`rootDir: "."`) so they are safe to share.

---

## What You Get in One Scan

- **Interactive Dependency Graph**: Visualizes module coupling, fan-in/fan-out instability, blast radius, and highlights runtime vs. type-only circular dependencies (Tarjan's SCC in `O(V + E)`). Export to **HTML Canvas**, **SVG**, **PNG**, **Mermaid**, or **Graphviz DOT**.
- **Dead Code & Unused Export Finder**: Reachability-based unused file detection, barrel-aware unused export propagation (`export * from`, `export { a as b } from`, Python `__all__`), and unused dependency checks across `package.json`, `pyproject.toml`, `requirements.txt`, and `go.mod` — each with a **0–100% confidence score**.
- **Bundle & Bloat Hotspots**: Pinpoints oversized files, deep nesting, high cyclomatic complexity, heavy npm packages (with lighter modern swap suggestions like `moment` → `dayjs`), overlapping duplicate dependencies, and large committed static assets.
- **Offline-First Security & Risk Checks**: Flags curated vulnerable/deprecated package ranges (24 offline advisories across npm, Python, and Go), floating/insecure specifiers, missing lockfiles, committed `.env`/private keys, dangerous runtime sinks (`eval`, `shell=True`, `pickle.loads`), and redacted secret patterns. Opt into `--online` for live [OSV.dev](https://osv.dev) checks.
- **AI Context Packer (`--pack`)**: Outputs clean, token-budgeted **Markdown** or **XML** summaries ranked by architectural centrality (tree, hubs, cycles, and exported signatures).
- **CI/CD Health Gate**: Exit with code `0` (pass), `1` (gate fail), or `2` (error), and export **JSON** or GitHub Code Scanning–ready **SARIF v2.1.0**.
- **Incremental Cache**: Content-hash + stat cache (`cache-v1.json`) automatically invalidates on file edits, config changes, or version bumps.

<div align="center">

![RepoProbe interactive single-file HTML dashboard rendered from examples/sample-ts-app](./docs/assets/dashboard-screenshot.png)

</div>

---

## How the Health Score Works

Every category starts at `100` and applies a smooth diminishing-returns penalty curve: `round(clamp(0, 100, 100 × e^(-penalty / scale)))`. The overall score is the rounded weighted sum.

| Category              | Weight | Scale | Max Deduction | Primary Penalty Inputs                                                                                   |
| --------------------- | :----: | :---: | :-----------: | -------------------------------------------------------------------------------------------------------- |
| **Architecture**      | `25%`  | `75`  |   `100 pts`   | Runtime cycles (`×16`), type-only cycles (`×4`), high-coupling nodes (`fanOut >= 12`), orphans           |
| **Dead Code Hygiene** | `25%`  | `70`  |   `100 pts`   | Unused file ratio (`×120`), unused export ratio (`×40`), unused dependencies (`×7`)                      |
| **Bundle & Bloat**    | `20%`  | `75`  |   `100 pts`   | Oversized files, heavy npm packages (capped at `18` each), duplicate groups (`×8`), large assets (`×10`) |
| **Maintainability**   | `15%`  | `65`  |   `100 pts`   | High-complexity files (`×10`), deep nesting (`×6`), long functions (`×6`), scaled by repo size           |
| **Security & Risk**   | `15%`  | `60`  |   `100 pts`   | `critical=35`, `high=18`, `medium=7`, `low=2.5`, `info=0.5`                                              |

**Grade Scale:** `A+` (`95–100`) · `A` (`90–94`) · `B` (`80–89`) · `C` (`70–79`) · `D` (`60–69`) · `F` (`0–59`)

See **[`docs/scoring.md`](./docs/scoring.md)** for exact formulas, confidence-score adjustments, and a full worked example matching `examples/sample-ts-app` (`66/100 D`).

---

## Why RepoProbe?

Most teams stitch together 5–7 separate tools with conflicting configs. RepoProbe provides a unified pulse check in one command:

| Capability                                           | RepoProbe |   Madge    |    Knip    | Depcheck  |  Repomix  | `npm audit` |
| ---------------------------------------------------- | :-------: | :--------: | :--------: | :-------: | :-------: | :---------: |
| Zero-config multi-language (JS/TS, Python, Go)       |  **Yes**  | JS/TS only | JS/TS only |  JS only  | Text only |   JS only   |
| Interactive HTML dependency graph (offline)          |  **Yes**  | Static SVG |     No     |    No     |    No     |     No      |
| Runtime vs. type-only cycle detection                |  **Yes**  |  Partial   |     No     |    No     |    No     |     No      |
| Dead files, barrel-aware exports & deps + confidence |  **Yes**  |     No     |    Yes     | Deps only |    No     |     No      |
| Bloat hotspots, heavy swaps & duplicate deps         |  **Yes**  |     No     |     No     |    No     |    No     |     No      |
| Offline security hints + secret redaction            |  **Yes**  |     No     |     No     |    No     |    No     | Online only |
| AI-ready Markdown/XML context pack (`--pack`)        |  **Yes**  |     No     |     No     |    No     |    Yes    |     No      |
| GitHub Actions SARIF v2.1.0 + CI score gate          |  **Yes**  |     No     |  Partial   |    No     |    No     |     No      |
| Single-command unified 0–100 health score            |  **Yes**  |     No     |     No     |    No     |    No     |     No      |

---

## Verification & Test Evidence

Measured locally on **2026-12-29** with **Node.js `v26.13.0`** (Windows x64) via `node dist/cli.js scan <target> --no-cache`:

| Target                       | Files | Code Lines | Scan Time | Score / Grade | Key Findings                                                                                                     |
| ---------------------------- | :---: | :--------: | :-------: | :-----------: | ---------------------------------------------------------------------------------------------------------------- |
| `examples/sample-ts-app`     |  `8`  |    `75`    |  `69 ms`  | `66/100 (D)`  | 1 runtime + 1 type-only cycle, 1 unused file, 4 unused exports, 2 unused deps, 5 heavy pkgs, 6 security findings |
| `examples/sample-python-app` |  `6`  |    `30`    |  `31 ms`  | `73/100 (C)`  | 1 runtime cycle, 1 unused file, 1 unused export, 1 unused dep, 5 security findings                               |
| `examples/sample-go-app`     |  `4`  |    `34`    |  `30 ms`  | `84/100 (B)`  | 1 runtime cycle, 0 unused files, 1 unused export, 2 unused deps, 2 security findings                             |
| **RepoProbe itself (`.`)**   | `63`  |  `9,776`   | `473 ms`  | `86/100 (B)`  | 0 cycles, 0 unused files, 33 unused exports, 0 unused deps, 1 oversized file, 0 security findings                |

**What is verified vs. not yet benchmarked:**

- Verified by automated Vitest unit & integration suites covering JS/TS (barrels, type imports, TSX, dynamic `import()`, `tsconfig` paths, CommonJS `require`, 3-node cycles, self-imports, comment/string sink ignoring), Python (`__init__.py`, relative imports, `__main__`, cycles), Go (multi-file packages, `internal/`, blank imports, `init()`, no fake same-package cycles), secret skipping in `--pack`, HTML XSS escaping, cache invalidation, and CLI exit codes.
- **Not yet benchmarked** on large third-party production monorepos (10,000+ files).

---

## Known Limitations

- **Static analysis only**: Dynamic expressions (e.g., ``import(`./${name}`)``), reflection, DI containers, and custom framework auto-discovery can produce false-positive dead code candidates. Always review before deleting.
- **Pure-TS parsers for Python & Go**: Faster and zero-native-addon, but not full `ast` / `go/ast` type-checkers (e.g., Go build tags and grouped `const (...)` blocks are not evaluated).
- **Offline advisory snapshot**: Bundles **24 curated advisories** (13 npm, 7 Python, 4 Go). New CVEs are not detected offline unless you opt into `--online` (OSV.dev). Pair with `npm audit`, `pip-audit`, `govulncheck`, or Dependabot.
- **Size & symlink caps**: Source files `> 2 MB` are skipped from AST parsing; symlinks are not followed by default; crawler caps at `50,000` files.

Read the full breakdown in **[`docs/limitations.md`](./docs/limitations.md)**.

---

## CLI & CI/CD Examples

```bash
# Enforce a CI health gate and upload SARIF to GitHub Code Scanning
npx repoprobe scan . --ci --min-score 75 --max-cycles 0 --fail-on high --format sarif -o repoprobe.sarif

# Export circular dependencies as a Mermaid diagram for a PR description
npx repoprobe graph . --format mermaid --cycles-only

# Generate a starter config + GitHub Actions workflow
npx repoprobe init --github-action
```

### GitHub Actions Snippet

```yaml
name: RepoProbe
on: [push, pull_request]
permissions:
  contents: read
  security-events: write

jobs:
  health:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - run: npx --yes repoprobe scan . --ci --min-score 75 --max-cycles 0 --format sarif -o repoprobe.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: repoprobe.sarif
```

---

## Sample Outputs

Explore live outputs generated directly from the included fixture repositories in [`examples/`](./examples/):

- [`examples/sample-ts-app/`](./examples/sample-ts-app/) — TypeScript billing app (runtime + type-only cycles, barrel re-exports, heavy/unused deps)
- [`examples/sample-python-app/`](./examples/sample-python-app/) — Python API package (relative imports, cycle, `__all__`, advisory hints)
- [`examples/sample-go-app/`](./examples/sample-go-app/) — Go service (`go.mod`, internal package cycle, unused exported function)
- [`examples/repoprobe-report.html`](./examples/repoprobe-report.html) — Self-contained interactive HTML dashboard
- [`examples/repoprobe-report.json`](./examples/repoprobe-report.json) — Machine-readable JSON report
- [`examples/repoprobe-report.sarif`](./examples/repoprobe-report.sarif) — SARIF v2.1.0 report
- [`examples/repoprobe-pack.md`](./examples/repoprobe-pack.md) / [`examples/repoprobe-pack.xml`](./examples/repoprobe-pack.xml) — AI context packs

---

## Documentation

- [How the Health Score Works](./docs/scoring.md)
- [Known Limitations](./docs/limitations.md)
- [CLI Reference & Rules (`RP001`–`RP010`)](./docs/cli-reference.md)
- [Architecture Guide](./docs/architecture.md)
- [Adding a New Language Analyzer](./docs/adding-a-language.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Security Policy](./SECURITY.md)

---

## Development

```bash
npm install
npm run check   # format:check + lint + typecheck + build + vitest
```

## License

MIT © [RepoProbe Contributors](./LICENSE)
