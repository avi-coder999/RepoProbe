# How the RepoProbe Health Score Works

Every number in this document comes directly from [`src/core/scorer.ts`](../src/core/scorer.ts), [`src/core/analyzers/deadCode.ts`](../src/core/analyzers/deadCode.ts), and [`src/core/analyzers/security.ts`](../src/core/analyzers/security.ts). There are no hidden heuristics or black-box multipliers.

---

## Core Formula

Each of the **5 categories** starts at `100` and applies a smooth diminishing-returns exponential penalty curve so both small repos and large monorepos scale predictably:

$$\text{categoryScore} = \text{round}\Big(\text{clamp}\big(0,\ 100,\ 100 - 100 \cdot (1 - e^{-\text{penalty} / \text{scale}})\big)\Big)$$

Which simplifies to:

$$\text{categoryScore} = \text{round}\Big(\text{clamp}\big(0,\ 100,\ 100 \cdot e^{-\text{penalty} / \text{scale}}\big)\Big)$$

The **overall 0–100 score** is the rounded weighted sum of the five integer category scores:

$$\text{overall} = \text{round}\Big(\text{clamp}\big(0,\ 100,\ \sum \text{categoryScore}_i \times \text{weight}_i\big)\Big)$$

---

## Category Weights, Scales & Penalty Rules

Let `denom = Math.max(1, totalFiles)`.

| Category              | Key            | Weight  | Scale | Starting Score | Exact Penalty Formula (`penalty`)                                                                                                           | Floor / Cap |
| --------------------- | -------------- | :-----: | :---: | :------------: | ------------------------------------------------------------------------------------------------------------------------------------------- | :---------: |
| **Architecture**      | `architecture` | **25%** | `75`  |     `100`      | `runtimeCycles × 16 + typeCycles × 4 + (highCouplingNodes / denom) × 45 + (orphanCount / denom) × 18` (`highCouplingNodes`: `fanOut >= 12`) |   `0–100`   |
| **Dead Code Hygiene** | `hygiene`      | **25%** | `70`  |     `100`      | `(unusedFiles / denom) × 120 + (unusedExports / Math.max(4, denom)) × 40 + unusedDependencies × 7`                                          |   `0–100`   |
| **Bundle & Bloat**    | `performance`  | **20%** | `75`  |     `100`      | `(oversizedFiles / denom) × 90 + Σ min(18, heavyPkg.estimatedGzipKb / 6) + duplicateGroups × 8 + largeAssets × 10`                          |   `0–100`   |
| **Maintainability**   | `complexity`   | **15%** | `65`  |     `100`      | `(complexFiles × 10 + deepNestingFiles × 6 + longFnFiles × 6) / Math.max(1, denom / 8)`                                                     |   `0–100`   |
| **Security & Risk**   | `security`     | **15%** | `60`  |     `100`      | `Σ severityWeight` where `critical=35`, `high=18`, `medium=7`, `low=2.5`, `info=0.5`                                                        |   `0–100`   |

Notes on flags feeding into **Bundle & Bloat** and **Maintainability** ([`src/core/analyzers/bloat.ts`](../src/core/analyzers/bloat.ts)):

- `oversized-lines` / `oversized-bytes`: `codeLines > thresholds.maxFileLines` (default `500`) or `bytes > thresholds.maxFileBytes` (default `25600`).
- `high-complexity`: max single function complexity `> thresholds.maxComplexity` (default `20`) OR total file complexity `> thresholds.maxComplexity × 4`.
- `deep-nesting`: `maxNestingDepth >= 5`.
- `long-function`: longest function `> thresholds.maxFunctionLines` (default `80`).
- `largeAssets`: non-source file `>= 500 KB` (`512,000` bytes).
- Heavy package penalty is individually capped at `18` points per package (`Math.min(18, estimatedGzipKb / 6)`).

---

## Letter-Grade Cutoffs

Defined in `gradeForScore()` in [`src/core/scorer.ts`](../src/core/scorer.ts):

| Score Range | Grade |
| :---------: | :---: |
|  `95–100`   | `A+`  |
|   `90–94`   |  `A`  |
|   `80–89`   |  `B`  |
|   `70–79`   |  `C`  |
|   `60–69`   |  `D`  |
|   `0–59`    |  `F`  |

---

## Confidence Scores (0–100%)

RepoProbe assigns numeric confidence values (0–100) rather than opaque labels. In [`src/core/analyzers/deadCode.ts`](../src/core/analyzers/deadCode.ts) and [`src/core/analyzers/security.ts`](../src/core/analyzers/security.ts), the exact rules are:

### Unused Files (`RP002`)

- **92%**: `fanIn === 0` (nothing imports the file and unreachable from any entrypoint).
- **78%**: only imported by other unreachable files (dead subgraph).
- Adjustments (clamped to `0–100`):
  - `−10` if filename matches `types|interfaces|constants|config|schema`.
  - `−25` if Python file with exports matching `handlers|views|models|tasks|routes.py` (possible framework discovery).
  - `−22` if `exports.length === 0 && imports.length > 0` (possible side-effect module run directly).

### Unused Exports (`RP003`)

- **88%**: symbol is referenced inside its own file (`usedInternally = true` — consider dropping `export`).
- **84%**: symbol is not referenced anywhere else.
- Adjustments (clamped to `0–100`):
  - `−18` for type-only exports (`interface`, `type`).
  - `−8` for `default` exports.
  - `−40` for Go exported methods (may implicitly satisfy an interface).

### Unused Dependencies (`RP004`)

- **88%**: npm runtime `dependencies`.
- **80%**: Go direct `require` in `go.mod`.
- **76%**: Python manifest dependencies (`pyproject.toml` / `requirements.txt`).
- **65%**: npm `devDependencies` (not matched in scripts/config/implicit dev tool allowlist).

### Security Findings (`RP008`–`RP010`)

- **98%**: unencrypted `http://` or `git://` dependency URL.
- **95%**: floating `*` / `latest` specifier, secret match in non-test code, or OSV.dev advisory (`--online`).
- **94%**: committed sensitive file (`.env`, `*.pem`, `*.key`, `id_rsa*`, etc.).
- **92%**: missing `go.sum`.
- **90%**: missing JS/Node.js lockfile.
- **88%**: offline curated advisory/deprecation match.
- **85%**: end-of-life `engines.node` (`<18`).
- **72%**: dangerous code sink regex match (`eval`, `new Function`, `shell=True`, etc.).
- **60%**: secret match inside a test file.

---

## Worked Example: `examples/sample-ts-app`

Verified against `node dist/cli.js scan examples/sample-ts-app --no-cache` (`8` files, `75` code lines, `2,621` bytes):

### 1. Architecture (`weight = 25%`, `scale = 75`)

- 1 runtime cycle (`src/services/auth.ts → src/services/billing.ts → src/services/auth.ts`): `+16`
- 1 type-only cycle (`src/models/team.ts → src/models/user.ts → src/models/team.ts`): `+4`
- 0 high-coupling nodes (`fanOut >= 12`): `+0`
- 1 orphan file (`src/legacy/oldFormatter.ts`, `fanIn=0, fanOut=0`): `(1 / 8) × 18 = +2.25`
- **Raw penalty**: `22.25`
- **Category score**: `round(100 × e^(-22.25 / 75))` = **`74/100`** (`−26 pts`)
- **Weighted contribution**: `74 × 0.25` = **`18.50`**

### 2. Dead Code Hygiene (`weight = 25%`, `scale = 70`)

- 1 unused file (`src/legacy/oldFormatter.ts`): `(1 / 8) × 120 = +15`
- 4 unused exports (`syncExternalLedger`, `calculateLegacyDiscount`, `Session`, `Invoice`): `(4 / 8) × 40 = +20`
- 2 unused dependencies (`node-fetch`, `uuid`): `2 × 7 = +14`
- **Raw penalty**: `49.00`
- **Category score**: `round(100 × e^(-49 / 70))` = **`50/100`** (`−50 pts`)
- **Weighted contribution**: `50 × 0.25` = **`12.50`**

### 3. Bundle & Bloat (`weight = 20%`, `scale = 75`)

- 0 oversized files: `+0`
- 5 heavy packages: `moment` `72/6 = 12`, `lodash` `25/6 = 4.17`, `node-fetch` `14/6 = 2.33`, `axios` `13/6 = 2.17`, `uuid` `4/6 = 0.67` → `+21.33`
- 1 overlapping dependency group (`axios`, `node-fetch`): `+8`
- 0 large assets: `+0`
- **Raw penalty**: `29.33`
- **Category score**: `round(100 × e^(-29.33 / 75))` = **`68/100`** (`−32 pts`)
- **Weighted contribution**: `68 × 0.20` = **`13.60`**

### 4. Maintainability (`weight = 15%`, `scale = 65`)

- 0 complex files, 0 deep-nesting files, 0 long-function files
- **Raw penalty**: `0`
- **Category score**: **`100/100`** (`0 pts`)
- **Weighted contribution**: `100 × 0.15` = **`15.00`**

### 5. Security & Risk (`weight = 15%`, `scale = 60`)

- `high`: `lodash <4.17.21` (`CVE-2021-23337`) → `+18`
- `high`: `eval()` sink at `src/legacy/oldFormatter.ts:8` → `+18`
- `medium`: `axios <1.6.0` (`CVE-2023-45857`) → `+7`
- `low`: `moment` maintenance mode → `+2.5`
- `low`: outdated `engines.node` (`>=16.0.0`) → `+2.5`
- `low`: missing lockfile → `+2.5`
- **Raw penalty**: `50.50`
- **Category score**: `round(100 × e^(-50.5 / 60))` = **`43/100`** (`−57 pts`)
- **Weighted contribution**: `43 × 0.15` = **`6.45`**

### Final Score

`18.50 + 12.50 + 13.60 + 15.00 + 6.45` = `66.05` → **`66/100 (Grade D)`** — matching the live CLI, JSON, and HTML outputs verbatim.

---

## Configuring Thresholds & CI Health Gates

Category weights are currently **fixed** in `src/core/scorer.ts` (custom weights are not yet exposed in `repoprobe.config.json`). You can configure **thresholds and gate behavior** via CLI flags or `repoprobe.config.json`:

```bash
# Fail with exit code 1 if score drops below 75, any runtime cycle exists, or high/critical issues appear
npx repoprobe scan . --ci --min-score 75 --max-cycles 0 --fail-on high
```

Available threshold keys in `repoprobe.config.json` (`thresholds.*`):

- `minScore` (default `0`)
- `maxCycles` (default unlimited; runtime cycles only)
- `maxUnusedFiles` / `maxUnusedExports` (default `null` / unlimited)
- `maxFileLines` (default `500`), `maxFileBytes` (default `25600`)
- `maxComplexity` (default `20`), `maxFunctionLines` (default `80`)
- `minDeadCodeConfidence` (default `50`)
- `failOn` (`critical` | `high` | `medium` | `low` | `info` | `none`, default `none`)

Rule severities can be overridden or disabled via `rules` in `repoprobe.config.json` (e.g., `"RP003": false` or `"RP001": "high"`).
