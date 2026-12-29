import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isIgnored, matchesAnyGlob, parseGitignore, type IgnoreRule } from '../utils/glob.js';
import { getExt, isInsideRoot, relativePosix } from '../utils/paths.js';

export const DEFAULT_IGNORE_DIRS = new Set<string>([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.repoprobe-cache',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
  'env',
  'vendor',
  'target',
]);

export const DEFAULT_IGNORE_GLOBS = [
  '**/*.min.js',
  '**/*.min.mjs',
  '**/*.min.css',
  '**/*.bundle.js',
  '**/*.map',
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
  '**/bun.lock',
  '**/bun.lockb',
  '**/poetry.lock',
  '**/uv.lock',
  '**/go.sum',
];

export interface CrawledFile {
  absolutePath: string;
  relativePath: string;
  ext: string;
  size: number;
  mtimeMs: number;
}

export interface CrawlResult {
  files: CrawledFile[];
  skippedIgnored: number;
  skippedBinary: number;
  allRelativePaths: string[];
  /** Manifest & lockfiles spotted even if excluded from code AST analysis. */
  metaFiles: CrawledFile[];
  /** Sensitive filenames spotted (e.g. .env, *.pem, id_rsa) for hygiene checks. */
  sensitiveFiles: string[];
}

const META_FILE_NAMES = new Set<string>([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'tsconfig.json',
  'pyproject.toml',
  'requirements.txt',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'go.mod',
  'go.sum',
]);

/** Check if a file path or basename matches sensitive credentials/key patterns. */
export function isSensitiveFilename(nameOrPath: string): boolean {
  const base = nameOrPath.split('/').pop() ?? nameOrPath;
  if (
    base === '.env' ||
    (base.startsWith('.env.') &&
      !base.endsWith('.example') &&
      !base.endsWith('.sample') &&
      !base.endsWith('.template'))
  ) {
    return true;
  }
  const lower = base.toLowerCase();
  if (
    lower.endsWith('.pem') ||
    lower.endsWith('.key') ||
    lower.endsWith('.p12') ||
    lower.endsWith('.pfx')
  ) {
    return true;
  }
  return (
    lower === '.npmrc' ||
    lower === 'credentials.json' ||
    lower.startsWith('id_rsa') ||
    lower.startsWith('id_ed25519') ||
    lower.startsWith('id_ecdsa')
  );
}

/** Detect binary buffers by checking for null bytes in the leading 8 KB chunk. */
export function isBinaryBuffer(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export interface CrawlOptions {
  rootDir: string;
  ignoreGlobs?: string[];
  includeGlobs?: string[];
  followSymlinks?: boolean;
  maxFiles?: number;
}

/** Crawl a repository respecting `.gitignore`, default ignores, and symlink safety. */
export async function crawlRepository(options: CrawlOptions): Promise<CrawlResult> {
  const rootDir = options.rootDir;
  const maxFiles = options.maxFiles ?? 50_000;
  const extraIgnore = options.ignoreGlobs ?? [];
  const includeGlobs = options.includeGlobs ?? [];
  const visitedDirs = new Set<string>();

  const files: CrawledFile[] = [];
  const allRelativePaths: string[] = [];
  const metaFiles: CrawledFile[] = [];
  const sensitiveFiles: string[] = [];
  let skippedIgnored = 0;
  const skippedBinary = 0;

  async function loadDirIgnore(dirAbs: string, dirRel: string): Promise<IgnoreRule[]> {
    try {
      const text = await readFile(join(dirAbs, '.gitignore'), 'utf8');
      return parseGitignore(text, dirRel);
    } catch {
      return [];
    }
  }

  const canonicalRoot = await realpath(rootDir).catch(() => rootDir);
  await walkWithRoot(canonicalRoot);

  async function walkWithRoot(root: string): Promise<void> {
    const startRules = await loadDirIgnore(root, '');
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      return;
    }
    visitedDirs.add(root);
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const name = entry.name;
      const absPath = join(root, name);
      const relPath = relativePosix(root, absPath);

      if (entry.isSymbolicLink() && !options.followSymlinks) continue;

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = await stat(absPath);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        if (DEFAULT_IGNORE_DIRS.has(name)) {
          skippedIgnored += 1;
          continue;
        }
        if (isIgnored(relPath, true, startRules) || matchesAnyGlob(`${relPath}/`, extraIgnore)) {
          skippedIgnored += 1;
          continue;
        }
        await walkCanonical(root, absPath, relPath, startRules);
        continue;
      }

      if (!isFile) continue;

      let fileStat;
      try {
        fileStat = await stat(absPath);
      } catch {
        continue;
      }

      const record: CrawledFile = {
        absolutePath: absPath,
        relativePath: relPath,
        ext: getExt(relPath),
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
      };
      if (META_FILE_NAMES.has(name)) metaFiles.push(record);
      if (isSensitiveFilename(name)) {
        if (!matchesAnyGlob(relPath, extraIgnore)) {
          sensitiveFiles.push(relPath);
        }
        skippedIgnored += 1;
        continue;
      }

      if (
        isIgnored(relPath, false, startRules) ||
        matchesAnyGlob(relPath, DEFAULT_IGNORE_GLOBS) ||
        matchesAnyGlob(relPath, extraIgnore)
      ) {
        skippedIgnored += 1;
        continue;
      }

      if (includeGlobs.length > 0 && !matchesAnyGlob(relPath, includeGlobs)) {
        continue;
      }

      allRelativePaths.push(relPath);
      files.push(record);
    }
  }

  async function walkCanonical(
    root: string,
    dirAbs: string,
    dirRel: string,
    inheritedRules: IgnoreRule[],
  ): Promise<void> {
    if (files.length >= maxFiles) return;
    let canonicalDir: string;
    try {
      canonicalDir = await realpath(dirAbs);
    } catch {
      return;
    }
    if (!isInsideRoot(root, canonicalDir) || visitedDirs.has(canonicalDir)) return;
    visitedDirs.add(canonicalDir);

    const localRules = await loadDirIgnore(canonicalDir, dirRel);
    const rules = localRules.length > 0 ? [...inheritedRules, ...localRules] : inheritedRules;

    let entries;
    try {
      entries = await readdir(canonicalDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const name = entry.name;
      const absPath = join(canonicalDir, name);
      const relPath = relativePosix(root, absPath);

      if (entry.isSymbolicLink() && !options.followSymlinks) continue;

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = await stat(absPath);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        if (DEFAULT_IGNORE_DIRS.has(name)) {
          skippedIgnored += 1;
          continue;
        }
        if (isIgnored(relPath, true, rules) || matchesAnyGlob(`${relPath}/`, extraIgnore)) {
          skippedIgnored += 1;
          continue;
        }
        await walkCanonical(root, absPath, relPath, rules);
        continue;
      }

      if (!isFile) continue;

      let fileStat;
      try {
        fileStat = await stat(absPath);
      } catch {
        continue;
      }

      const record: CrawledFile = {
        absolutePath: absPath,
        relativePath: relPath,
        ext: getExt(relPath),
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
      };
      if (META_FILE_NAMES.has(name)) metaFiles.push(record);
      if (isSensitiveFilename(name)) {
        if (!matchesAnyGlob(relPath, extraIgnore)) {
          sensitiveFiles.push(relPath);
        }
        skippedIgnored += 1;
        continue;
      }

      if (
        isIgnored(relPath, false, rules) ||
        matchesAnyGlob(relPath, DEFAULT_IGNORE_GLOBS) ||
        matchesAnyGlob(relPath, extraIgnore)
      ) {
        skippedIgnored += 1;
        continue;
      }

      if (includeGlobs.length > 0 && !matchesAnyGlob(relPath, includeGlobs)) {
        continue;
      }

      allRelativePaths.push(relPath);
      files.push(record);
    }
  }

  return {
    files,
    skippedIgnored,
    skippedBinary,
    allRelativePaths,
    metaFiles,
    sensitiveFiles,
  };
}
