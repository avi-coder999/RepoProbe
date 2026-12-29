# CLI Reference

## Commands

| Command                  | Description                                                               |
| ------------------------ | ------------------------------------------------------------------------- |
| `repoprobe [path]`       | Default alias for `repoprobe scan [path]`                                 |
| `repoprobe scan [path]`  | Full health scan with terminal, HTML, JSON, or SARIF output               |
| `repoprobe graph [path]` | Export dependency graph (`terminal`, `html`, `mermaid`, `dot`, `json`)    |
| `repoprobe pack [path]`  | Generate token-optimized Markdown or XML AI context pack                  |
| `repoprobe init [path]`  | Scaffold `repoprobe.config.json` (and optionally GitHub Actions workflow) |

## Options

### `scan` (Default)

- `-f, --format <fmt>`: `terminal` | `html` | `json` | `sarif` (default: `terminal`)
- `-o, --output <file>`: Write output to file (use `-` for stdout)
- `--html` / `--json` / `--sarif`: Shorthand format selectors
- `--ci`: Non-interactive CI mode
- `--min-score <0-100>`, `--max-cycles <n>`, `--max-unused-files <n>`, `--max-unused-exports <n>`, `--fail-on <severity>`: CI gate thresholds
- `--ignore <glob>`: Extra ignore glob (repeatable)
- `--online`: Opt in to public OSV.dev dependency advisory lookups
- `--no-cache`, `--cache-dir <dir>`: Control incremental caching
- `-c, --config <path>`: Explicit configuration file path
- `--open`: Open generated HTML dashboard in default browser
- `--minify`: Minify JSON output
- `--no-color`, `-q, --quiet`, `-V, --verbose`

### `graph`

- `-f, --format <fmt>`: `terminal` | `html` | `mermaid` | `dot` | `json`
- `--cycles-only`: Include only nodes and edges involved in circular dependencies
- `-o, --output <file>`: Output file path

### `pack`

- `-f, --format <fmt>`: `md` | `xml` (default: `md`)
- `--max-tokens <n>`: Approximate token budget target (default: `16000`)
- `--focus <glob>`: Prioritize matching paths (repeatable)
- `--include-tests`: Include test files
- `--no-tree`, `--no-graph`, `--no-signatures`: Omit specific sections
- `-o, --output <file>`: Output file path

### `init`

- `--force`: Overwrite existing `repoprobe.config.json`
- `--dry-run`: Preview files that would be created without writing to disk
- `--github-action`: Also scaffold `.github/workflows/repoprobe.yml`

## Exit Codes

| Code | Meaning                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------ |
| `0`  | Success (and all configured CI health gates passed)                                                          |
| `1`  | CI health gate failed (e.g. score below `--min-score`, cycles above `--max-cycles`, or issue >= `--fail-on`) |
| `2`  | Invalid CLI usage, configuration error, or inaccessible target path                                          |

## Rules Catalog (`RP001`–`RP010`)

| Rule ID | Category     | Default Severity    | Description                                                                               |
| ------- | ------------ | ------------------- | ----------------------------------------------------------------------------------------- |
| `RP001` | architecture | high / medium / low | Circular dependency (`low` for type-only, `medium` for 2-file runtime, `high` for 3+ SCC) |
| `RP002` | hygiene      | medium / low        | Unreachable / unused source file                                                          |
| `RP003` | hygiene      | low                 | Exported symbol with no detected external consumer                                        |
| `RP004` | hygiene      | medium / low        | Declared dependency not referenced by imports or scripts                                  |
| `RP005` | performance  | medium / high       | Oversized source file or large static asset (≥500 KB)                                     |
| `RP006` | complexity   | medium / high       | High cyclomatic complexity                                                                |
| `RP007` | performance  | low / medium        | Heavy or overlapping duplicate package                                                    |
| `RP008` | security     | critical – low      | Offline advisory, deprecated package, or unpinned/insecure specifier                      |
| `RP009` | security     | critical – low      | Potential secret (redacted), sensitive file, or dangerous sink                            |
| `RP010` | security     | low                 | Missing lockfile or end-of-life `engines.node`                                            |

Suppress a single line from secret/sink pattern checks by adding `repoprobe-ignore` in a comment on that line.

## Configuration (`repoprobe.config.json`)

RepoProbe searches for `repoprobe.config.json`, `.repoproberc.json`, `.repoproberc`, or a `"repoprobe"` object inside `package.json`. Zero config is required.

```json
{
  "ignore": ["**/*.generated.*", "fixtures/**"],
  "entrypoints": ["src/index.ts", "src/cli/index.ts"],
  "cache": true,
  "cacheDir": ".repoprobe-cache",
  "thresholds": {
    "minScore": 70,
    "maxCycles": 0,
    "maxUnusedFiles": null,
    "maxUnusedExports": null,
    "maxFileLines": 500,
    "maxFileBytes": 25600,
    "maxComplexity": 20,
    "maxFunctionLines": 80,
    "minDeadCodeConfidence": 50,
    "failOn": "critical"
  },
  "rules": {
    "RP001": "high",
    "RP003": false
  },
  "pack": {
    "format": "md",
    "maxTokens": 16000,
    "includeTree": true,
    "includeGraph": true,
    "includeSignatures": true
  }
}
```

## Environment Variables

- `NO_COLOR`: Disable ANSI terminal colors when non-empty.
- `FORCE_COLOR`: Force ANSI colors even when stdout is redirected.
