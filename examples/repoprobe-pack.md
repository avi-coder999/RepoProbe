# RepoProbe Context Pack: sample-ts-app

> Generated 2026-12-29T07:38:07.083Z • Health Score: **66/100 (D)**

## Overview
- **Files**: 8 (75 code lines, 2.6 KB)
- **Languages**: typescript (100%)
- **Entrypoints**: `src/index.ts`
- **Circular Dependencies**: 2
- **Dead Code**: 1 unused files, 4 unused exports, 2 unused deps
- **Security Findings**: 6

## Key Architectural Risks & Priorities
- **[HIGH]** Resolve 2 critical/high security finding(s) — Rotate any flagged credentials, remove committed secrets, and patch affected dependencies first.
- **[HIGH]** Break 1 runtime circular dependency — Start with src/services/auth.ts → src/services/billing.ts → src/services/auth.ts by extracting shared types/helpers into a lower-level module.
- **[MEDIUM]** Remove 2 unused dependencies — Candidates include: node-fetch, uuid. Pruning cuts install time, attack surface, and bundle size.
- **[MEDIUM]** Audit & delete 1 unreachable file(s) — Top candidate: src/legacy/oldFormatter.ts (92% confidence).
- **[MEDIUM]** Replace heavy dependency "moment" (~72 KB gzip) — Consider switching to dayjs (2 KB) or date-fns (tree-shakable) or native Intl/Temporal.

## Directory Structure
```text
└── src/
    ├── legacy/
    │   └── oldFormatter.ts (6L)
    ├── models/
    │   ├── team.ts (5L)
    │   └── user.ts (6L, in:3)
    ├── services/
    │   ├── auth.ts (11L)
    │   └── billing.ts (24L)
    ├── utils/
    │   ├── index.ts (1L)
    │   └── pricing.ts (15L)
    └── index.ts (7L, entry)
```

## Dependency Architecture
### Core Hubs (Highest Coupling & Blast Radius)
- `src/models/user.ts` (fan-in: 3, fan-out: 1, blast radius: 4)
- `src/services/billing.ts` (fan-in: 2, fan-out: 3, blast radius: 2)
- `src/utils/index.ts` (fan-in: 2, fan-out: 1, blast radius: 3)

### Circular Dependencies
- [runtime] src/services/auth.ts → src/services/billing.ts → src/services/auth.ts
- [type-only] src/models/team.ts → src/models/user.ts → src/models/team.ts

## Module Interfaces & Exports

### `src/index.ts` (7L) — *entrypoint*
- **Imports**: `src/models/user.ts`, `src/services/billing.ts`, `src/utils/index.ts`
```ts
// Handle a checkout request for a given user and line items.
export function runCheckout(user: User, amounts: number[]): string
```

### `src/models/user.ts` (6L) — *imported by 3*
- **Imports**: `src/models/team.ts`
```ts
export interface User { id: string; email: string; team?: Team }
```

### `src/services/billing.ts` (24L) — *imported by 2*
- **Imports**: `src/models/user.ts`, `src/services/auth.ts`, `src/utils/index.ts`
```ts
export interface Invoice { id: string; userId: string; total: number }
export function createInvoice(user: User, amounts: number[]): Invoice
export function getBillingTier(userId: string): string
export async function syncExternalLedger(invoice: Invoice): Promise<void>
```

### `src/utils/index.ts` (1L) — *imported by 2*
- **Imports**: `src/utils/pricing.ts`
```ts
export { applyTax } from './pricing.js'
export { formatCurrency } from './pricing.js'
export { sumAmounts } from './pricing.js'
```

### `src/utils/pricing.ts` (15L) — *imported by 1*
```ts
export function sumAmounts(amounts: number[]): number
export function applyTax(subtotal: number, rate: number): number
export function formatCurrency(amount: number): string
// Intentionally unused export for RepoProbe demonstration.
export function calculateLegacyDiscount(amount: number): number
```

### `src/services/auth.ts` (11L) — *imported by 1*
- **Imports**: `src/services/billing.ts`
```ts
export interface Session { token: string; tier: string }
export function getActiveSession(userId: string): Session
```

### `src/models/team.ts` (5L) — *imported by 1*
- **Imports**: `src/models/user.ts`
```ts
export interface Team { id: string; members: User[] }
```

### `src/legacy/oldFormatter.ts` (6L)
```ts
// Intentionally unreachable legacy module demonstrating dead-file detection.
export function formatLegacyDate(input: string): string
export function evaluateDynamicRule(expr: string): unknown
```

---
*Token budget: ~1,057 / 16,000 est. tokens • 8/8 modules summarized.*