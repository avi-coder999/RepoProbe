<div align="center">

# ◆ RepoProbe

**One zero-config command to diagnose any codebase — dead code, circular dependencies, bloat hotspots, security risks, and AI-ready context packs.**

[![CI](https://github.com/YOUR_USERNAME/repoprobe/actions/workflows/ci.yml/badge.svg)](https://github.com/YOUR_USERNAME/repoprobe/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/repoprobe.svg?color=06b6d4)](https://www.npmjs.com/package/repoprobe)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-38bdf8.svg)](CONTRIBUTING.md)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933.svg)](package.json)

<br />

<!-- Placeholder: Replace with recorded terminal demo GIF -->

![RepoProbe Terminal Demo](docs/assets/terminal-demo.gif)
_Placeholder: terminal health report demo (`npx repoprobe .`)_

</div>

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

## What You Get in One Scan

- **Interactive Dependency Graph**: Visualizes module coupling, fan-in/fan-out instability, blast radius, and highlights runtime vs. type-only circular dependencies (Tarjan's SCC in `O(V + E)`). Export to **HTML Canvas**, **SVG**, **PNG**, **Mermaid**, or **Graphviz DOT**.
- **Dead Code & Unused Export Finder**: Reachability-based unused file detection, barrel-aware unused export propagation (`export * from`, `export { a as b } from`, Python `__all__`), and unused dependency checks across `package.json`, `pyproject.toml`, `requirements.txt`, and `go.mod` — each with a **0–100% confidence score**.
- **Bundle & Bloat Hotspots**: Pinpoints oversized files, deep nesting, high cyclomatic complexity, heavy npm packages (with lighter modern swap suggestions like `moment` → `dayjs`), overlapping duplicate dependencies, and large committed static assets.
- **Offline-First Security & Risk Checks**: Flags known vulnerable/deprecated package ranges (real semver matching), floating/insecure specifiers, missing lockfiles, committed `.env`/private keys, dangerous runtime sinks (`eval`, `shell=True`, `pickle.loads`), and redacted secret patterns. Opt into `--online` for live [OSV.dev](https://osv.dev) checks.
- **AI Context Packer (`--pack`)**: Outputs clean, token-budgeted **Markdown** or **XML** summaries ranked by architectural centrality (tree, hubs, cycles, and exported signatures).
- **CI/CD Health Gate**: Exit with code `0` (pass), `1` (gate fail), or `2` (error), and export **JSON** or GitHub Code Scanning–ready **SARIF v2.1.0**.
- **Blazing Fast & Cached**: Incremental content-hash + stat cache (`cache-v1.json`) makes repeat scans finish in **tens of milliseconds**.

<div align="center">

<!-- Placeholder: Replace with screenshot of examples/repoprobe-report.html -->

![RepoProbe Interactive HTML Dashboard](docs/assets/dashboard-screenshot.png)
_Placeholder: interactive single-file HTML dashboard (`examples/repoprobe-report.html`)_

</div>

---

## What Leaves Your Machine? Nothing.

RepoProbe runs **100% locally and offline by default**:

- **Zero network calls** during standard `scan`, `graph`, `pack`, or `init` runs (unless you explicitly pass `--online` to query public OSV.dev package advisories).
- **Zero code execution**: target repositories are parsed statically; your project code is never imported or executed.
- **Secret-safe `--pack` & redaction**: sensitive files (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `credentials.json`, `.npmrc`, `*.p12`, `*.pfx`) are excluded from AI context packs, and matched secret tokens in security findings are redacted.
- **Portable reports**: exported HTML and JSON reports strip local machine paths (`rootDir`) so they are safe to share.

---

## Why RepoProbe?

Most teams stitch together 5–7 separate tools with conflicting configs and slow startups. RepoProbe gives you a unified, shareable pulse check in a single command:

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

Explore live outputs generated directly from the included fixture repositories in [`examples/`](examples/):

- [`examples/sample-ts-app/`](examples/sample-ts-app/) — TypeScript billing app (runtime + type-only cycles, barrel re-exports, heavy/unused deps)
- [`examples/sample-python-app/`](examples/sample-python-app/) — Python API package (relative imports, cycle, `__all__`, advisory hints)
- [`examples/sample-go-app/`](examples/sample-go-app/) — Go service (`go.mod`, internal package cycle, unused exported function)
- [`examples/repoprobe-report.html`](examples/repoprobe-report.html) — Self-contained interactive HTML dashboard
- [`examples/repoprobe-report.sarif`](examples/repoprobe-report.sarif) — SARIF v2.1.0 report
- [`examples/repoprobe-pack.md`](examples/repoprobe-pack.md) / [`examples/repoprobe-pack.xml`](examples/repoprobe-pack.xml) — AI context packs

---

## Documentation

- [CLI Reference & Rules (`RP001`–`RP010`)](docs/cli-reference.md)
- [Architecture Guide](docs/architecture.md)
- [Adding a New Language Analyzer](docs/adding-a-language.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)

---

## Development

```bash
npm install
npm run check   # format:check + lint + typecheck + build + vitest
```

## License

MIT © [RepoProbe Contributors](LICENSE)
