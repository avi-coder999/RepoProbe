export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

const SEMVER_RX = /v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?/;

/** Extract a coerced SemVer tuple from common npm/PyPI/Go version strings. */
export function parseSemver(raw: string): SemVer | null {
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '*' || cleaned === 'latest' || cleaned === 'x') {
    return null;
  }
  const match = SEMVER_RX.exec(cleaned);
  if (!match || match[1] === undefined) return null;

  const major = Number.parseInt(match[1], 10);
  const minor =
    match[2] === undefined || match[2] === 'x' || match[2] === 'X' || match[2] === '*'
      ? 0
      : Number.parseInt(match[2], 10);
  const patch =
    match[3] === undefined || match[3] === 'x' || match[3] === 'X' || match[3] === '*'
      ? 0
      : Number.parseInt(match[3], 10);

  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) {
    return null;
  }

  return { major, minor, patch, prerelease: match[4] ?? '' };
}

/** Compare two SemVer objects: returns -1, 0, or 1. */
export function compareSemver(a: SemVer, b: SemVer): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.prerelease === b.prerelease) return 0;
  if (a.prerelease === '') return 1;
  if (b.prerelease === '') return -1;
  return a.prerelease < b.prerelease ? -1 : 1;
}

/**
 * Evaluate whether a declared version specifier falls inside a simple comparator
 * range such as `<4.17.21`, `>=1.0.0 <2.0.0`, or `<1.2.6 || >=1.3.0 <1.3.2`.
 * Note: For caret/tilde specifiers like `^4.17.15`, we evaluate the minimum
 * resolvable version (`4.17.15`) so potentially vulnerable ranges are surfaced.
 */
export function satisfiesRange(versionSpec: string, range: string): boolean {
  const version = parseSemver(versionSpec);
  if (!version) return false;

  const trimmedRange = range.trim();
  if (trimmedRange === '*' || trimmedRange === '') return true;

  const orGroups = trimmedRange
    .split('||')
    .map((g) => g.trim())
    .filter(Boolean);
  for (const group of orGroups) {
    const tokens = group.split(/[\s,]+/).filter(Boolean);
    let allMatch = true;

    for (const token of tokens) {
      const opMatch = /^(<=|>=|<|>|==|=)?(.+)$/.exec(token);
      if (!opMatch || opMatch[2] === undefined) {
        allMatch = false;
        break;
      }
      const op = opMatch[1] ?? '=';
      const target = parseSemver(opMatch[2]);
      if (!target) {
        allMatch = false;
        break;
      }
      const cmp = compareSemver(version, target);
      const ok =
        (op === '<' && cmp < 0) ||
        (op === '<=' && cmp <= 0) ||
        (op === '>' && cmp > 0) ||
        (op === '>=' && cmp >= 0) ||
        ((op === '=' || op === '==') && cmp === 0);

      if (!ok) {
        allMatch = false;
        break;
      }
    }

    if (allMatch) return true;
  }

  return false;
}
