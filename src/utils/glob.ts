import { toPosix } from './paths.js';

/** Expand simple single-level `{a,b}` brace groups in a glob pattern. */
function expandBraces(pattern: string): string[] {
  const match = /\{([^{}]+)\}/.exec(pattern);
  if (!match || match[1] === undefined) return [pattern];
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index + match[0].length);
  const parts = match[1].split(',');
  return parts.flatMap((part) => expandBraces(`${prefix}${part}${suffix}`));
}

/** Convert a single glob expression (no brace expansion) into a RegExp. */
export function globToRegExp(glob: string): RegExp {
  // Collapse repeated ** segments so malformed globs cannot cause backtracking.
  const normalized = toPosix(glob.trim())
    .replace(/(?:\*\*\/)+/g, '**/')
    .replace(/\*{3,}/g, '**');
  let regex = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i] ?? '';
    const next = normalized[i + 1] ?? '';

    if (ch === '*') {
      if (next === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
        } else {
          regex += '.*';
          i += 2;
        }
      } else {
        regex += '[^/]*';
        i += 1;
      }
      continue;
    }

    if (ch === '?') {
      regex += '[^/]';
      i += 1;
      continue;
    }

    if (ch === '[') {
      const closeIdx = normalized.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        let content = normalized.slice(i + 1, closeIdx);
        if (content.startsWith('!')) {
          content = `^${content.slice(1)}`;
        }
        regex += `[${content}]`;
        i = closeIdx + 1;
        continue;
      }
    }

    // Escape regex metacharacters.
    if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
    i += 1;
  }

  regex += '$';
  return new RegExp(regex);
}

/** Compile a glob pattern (supporting `{a,b}` braces and `**`). */
export function compileGlob(pattern: string): RegExp[] {
  const cleaned = toPosix(pattern.trim());
  if (!cleaned) return [];
  return expandBraces(cleaned).map((part) => globToRegExp(part));
}

/** Test if a POSIX relative path matches any of the supplied glob patterns. */
export function matchesAnyGlob(relativePath: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  const target = toPosix(relativePath);
  for (const raw of patterns) {
    const regexes = compileGlob(raw);
    if (regexes.some((rx) => rx.test(target))) {
      return true;
    }
  }
  return false;
}

export interface IgnoreRule {
  regexes: RegExp[];
  negated: boolean;
  dirOnly: boolean;
  baseDir: string;
}

/** Parse lines from a `.gitignore` file anchored at `baseDir` (POSIX relative path). */
export function parseGitignore(content: string, baseDir = ''): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  const normalizedBase =
    baseDir === '' || baseDir === '.' ? '' : toPosix(baseDir).replace(/\/+$/, '');

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Handle escaped leading # or !
    if (line.startsWith('\\#') || line.startsWith('\\!')) {
      line = line.slice(1);
    }

    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1);
    }

    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }

    if (!line) continue;

    const anchored = line.startsWith('/') || line.includes('/');
    if (line.startsWith('/')) {
      line = line.slice(1);
    }

    const pattern = anchored ? line : `**/${line}`;
    const fullPattern = normalizedBase ? `${normalizedBase}/${pattern}` : pattern;
    const regexes = compileGlob(fullPattern);
    if (dirOnly) {
      regexes.push(...compileGlob(`${fullPattern}/**`));
    }
    rules.push({ regexes, negated, dirOnly, baseDir: normalizedBase });
  }

  return rules;
}

/** Evaluate ordered ignore rules against a POSIX relative path. */
export function isIgnored(relativePath: string, isDir: boolean, rules: IgnoreRule[]): boolean {
  const target = toPosix(relativePath).replace(/\/+$/, '');
  let ignored = false;

  for (const rule of rules) {
    if (rule.dirOnly && !isDir) {
      // Allow matching files nested under an ignored directory via the `/**` rule
      const insideDir = rule.regexes.some((rx) => rx.test(target));
      if (!insideDir) continue;
    }
    if (rule.regexes.some((rx) => rx.test(target))) {
      ignored = !rule.negated;
    }
  }

  return ignored;
}
