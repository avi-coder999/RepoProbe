import { readFile } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import type { CrawledFile } from './crawler.js';
import { toPosix } from '../utils/paths.js';

export interface DeclaredDependency {
  name: string;
  version: string;
  manifest: string;
  ecosystem: 'npm' | 'python' | 'go';
  section:
    'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies' | 'require';
}

export interface PackageJsonInfo {
  manifest: string;
  dir: string;
  name?: string;
  main?: string;
  module?: string;
  types?: string;
  bin: string[];
  exportsTargets: string[];
  importsMap: Record<string, string>;
  scripts: Record<string, string>;
  enginesNode?: string;
  dependencies: DeclaredDependency[];
}

export interface TsConfigInfo {
  manifest: string;
  dir: string;
  baseUrl?: string;
  paths: Record<string, string[]>;
}

export interface GoModInfo {
  manifest: string;
  dir: string;
  modulePath: string;
  goVersion?: string;
  replaces: Array<{ from: string; to: string }>;
  dependencies: DeclaredDependency[];
}

export interface PythonManifestInfo {
  manifest: string;
  dir: string;
  scripts: string[];
  dependencies: DeclaredDependency[];
}

export interface RepoManifests {
  packages: PackageJsonInfo[];
  tsConfigs: TsConfigInfo[];
  goMods: GoModInfo[];
  pythonManifests: PythonManifestInfo[];
  lockfiles: string[];
  allDependencies: DeclaredDependency[];
}

/** Strip line and block JSON comments and trailing commas safely (respecting strings). */
export function stripJsonComments(input: string): string {
  let out = '';
  let i = 0;
  let inString = false;

  while (i < input.length) {
    const ch = input[i] ?? '';
    const next = input[i + 1] ?? '';

    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out.replace(/,(\s*[}\]])/g, '$1');
}

function collectExportTargets(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (value.startsWith('./')) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectExportTargets(v, out);
    }
  }
}

function parsePackageJson(manifest: string, raw: string): PackageJsonInfo | null {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!pkg || typeof pkg !== 'object') return null;

  const dir = dirname(toPosix(manifest)) === '.' ? '' : toPosix(dirname(manifest));
  const bin: string[] = [];
  if (typeof pkg.bin === 'string') bin.push(pkg.bin);
  else if (pkg.bin && typeof pkg.bin === 'object') {
    for (const target of Object.values(pkg.bin as Record<string, unknown>)) {
      if (typeof target === 'string') bin.push(target);
    }
  }

  const exportsTargets: string[] = [];
  collectExportTargets(pkg.exports, exportsTargets);

  const importsMap: Record<string, string> = {};
  if (pkg.imports && typeof pkg.imports === 'object') {
    for (const [k, v] of Object.entries(pkg.imports as Record<string, unknown>)) {
      if (typeof v === 'string') importsMap[k] = v;
      else if (v && typeof v === 'object') {
        const defaultTarget = (v as Record<string, unknown>).default;
        if (typeof defaultTarget === 'string') importsMap[k] = defaultTarget;
      }
    }
  }

  const scripts: Record<string, string> = {};
  if (pkg.scripts && typeof pkg.scripts === 'object') {
    for (const [k, v] of Object.entries(pkg.scripts as Record<string, unknown>)) {
      if (typeof v === 'string') scripts[k] = v;
    }
  }

  const dependencies: DeclaredDependency[] = [];
  const sections = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ] as const;

  for (const section of sections) {
    const table = pkg[section];
    if (!table || typeof table !== 'object') continue;
    for (const [depName, depVer] of Object.entries(table as Record<string, unknown>)) {
      if (typeof depVer === 'string') {
        dependencies.push({
          name: depName,
          version: depVer,
          manifest,
          ecosystem: 'npm',
          section,
        });
      }
    }
  }

  const engines = pkg.engines as Record<string, unknown> | undefined;
  return {
    manifest,
    dir,
    name: typeof pkg.name === 'string' ? pkg.name : undefined,
    main: typeof pkg.main === 'string' ? pkg.main : undefined,
    module: typeof pkg.module === 'string' ? pkg.module : undefined,
    types: typeof pkg.types === 'string' ? pkg.types : undefined,
    bin,
    exportsTargets,
    importsMap,
    scripts,
    enginesNode: typeof engines?.node === 'string' ? engines.node : undefined,
    dependencies,
  };
}

function parseTsConfig(manifest: string, raw: string): TsConfigInfo | null {
  try {
    const cfg = JSON.parse(stripJsonComments(raw)) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const dir = dirname(toPosix(manifest)) === '.' ? '' : toPosix(dirname(manifest));
    const baseUrl =
      typeof cfg.compilerOptions?.baseUrl === 'string' ? cfg.compilerOptions.baseUrl : undefined;
    const paths: Record<string, string[]> = {};
    if (cfg.compilerOptions?.paths && typeof cfg.compilerOptions.paths === 'object') {
      for (const [k, v] of Object.entries(cfg.compilerOptions.paths)) {
        if (Array.isArray(v)) {
          paths[k] = v.filter((item): item is string => typeof item === 'string');
        }
      }
    }
    return { manifest, dir, baseUrl, paths };
  } catch {
    return null;
  }
}

export function parseGoModContent(manifest: string, raw: string): GoModInfo {
  const dir = dirname(toPosix(manifest)) === '.' ? '' : toPosix(dirname(manifest));
  let modulePath = '';
  let goVersion: string | undefined;
  const replaces: Array<{ from: string; to: string }> = [];
  const dependencies: DeclaredDependency[] = [];

  let block: 'none' | 'require' | 'replace' = 'none';
  for (const rawLine of raw.split(/\r?\n/)) {
    const noComment = rawLine.replace(/\/\/.*$/, '').trim();
    if (!noComment) continue;

    if (block !== 'none') {
      if (noComment === ')') {
        block = 'none';
        continue;
      }
      if (block === 'require') {
        const parts = noComment.split(/\s+/);
        const mod = parts[0];
        const ver = parts[1];
        if (mod && ver && !rawLine.includes('// indirect')) {
          dependencies.push({
            name: mod,
            version: ver,
            manifest,
            ecosystem: 'go',
            section: 'require',
          });
        }
      } else if (block === 'replace') {
        const arrow = noComment.split('=>');
        if (arrow.length === 2 && arrow[0] && arrow[1]) {
          replaces.push({
            from: arrow[0].trim().split(/\s+/)[0] ?? '',
            to: arrow[1].trim().split(/\s+/)[0] ?? '',
          });
        }
      }
      continue;
    }

    if (noComment.startsWith('module ')) {
      modulePath = noComment.slice(7).trim().replace(/^"|"$/g, '');
    } else if (noComment.startsWith('go ')) {
      goVersion = noComment.slice(3).trim();
    } else if (noComment === 'require (') {
      block = 'require';
    } else if (noComment.startsWith('require ')) {
      const parts = noComment.slice(8).trim().split(/\s+/);
      if (parts[0] && parts[1] && !rawLine.includes('// indirect')) {
        dependencies.push({
          name: parts[0],
          version: parts[1],
          manifest,
          ecosystem: 'go',
          section: 'require',
        });
      }
    } else if (noComment === 'replace (') {
      block = 'replace';
    } else if (noComment.startsWith('replace ')) {
      const arrow = noComment.slice(8).split('=>');
      if (arrow.length === 2 && arrow[0] && arrow[1]) {
        replaces.push({
          from: arrow[0].trim().split(/\s+/)[0] ?? '',
          to: arrow[1].trim().split(/\s+/)[0] ?? '',
        });
      }
    }
  }

  return { manifest, dir, modulePath, goVersion, replaces, dependencies };
}

function normalizePyDep(spec: string): { name: string; version: string } | null {
  const cleaned = spec.split(';')[0]?.trim() ?? '';
  if (!cleaned || cleaned.startsWith('#') || cleaned.startsWith('-')) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(cleaned);
  if (!match || !match[1]) return null;
  const name = match[1].toLowerCase().replace(/[-_.]+/g, '-');
  const version = (match[2] ?? '').trim() || '*';
  return { name, version };
}

function parseRequirementsTxt(manifest: string, raw: string): PythonManifestInfo {
  const dir = dirname(toPosix(manifest)) === '.' ? '' : toPosix(dirname(manifest));
  const dependencies: DeclaredDependency[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const dep = normalizePyDep(line);
    if (dep) {
      dependencies.push({
        name: dep.name,
        version: dep.version,
        manifest,
        ecosystem: 'python',
        section: 'dependencies',
      });
    }
  }
  return { manifest, dir, scripts: [], dependencies };
}

function parsePyProjectToml(manifest: string, raw: string): PythonManifestInfo {
  const dir = dirname(toPosix(manifest)) === '.' ? '' : toPosix(dirname(manifest));
  const dependencies: DeclaredDependency[] = [];
  const scripts: string[] = [];

  // Extract `[project] dependencies = [...]`
  const projectDepsMatch = /\[project\][\s\S]*?dependencies\s*=\s*\[([\s\S]*?)\]/.exec(raw);
  if (projectDepsMatch?.[1]) {
    for (const m of projectDepsMatch[1].matchAll(/["']([^"']+)["']/g)) {
      if (m[1]) {
        const dep = normalizePyDep(m[1]);
        if (dep) {
          dependencies.push({
            name: dep.name,
            version: dep.version,
            manifest,
            ecosystem: 'python',
            section: 'dependencies',
          });
        }
      }
    }
  }

  // Extract `[tool.poetry.dependencies]`
  const poetrySection = /\[tool\.poetry\.dependencies\]([\s\S]*?)(?=\n\[|$)/.exec(raw);
  if (poetrySection?.[1]) {
    for (const line of poetrySection[1].split(/\r?\n/)) {
      const m = /^([A-Za-z0-9._-]+)\s*=\s*["']?([^"'\n#]+)["']?/.exec(line.trim());
      if (m?.[1] && m[2] && m[1].toLowerCase() !== 'python') {
        dependencies.push({
          name: m[1].toLowerCase().replace(/[-_.]+/g, '-'),
          version: m[2].trim(),
          manifest,
          ecosystem: 'python',
          section: 'dependencies',
        });
      }
    }
  }

  // Extract `[project.scripts]` targets
  const scriptsSection = /\[project\.scripts\]([\s\S]*?)(?=\n\[|$)/.exec(raw);
  if (scriptsSection?.[1]) {
    for (const line of scriptsSection[1].split(/\r?\n/)) {
      const m = /=\s*["']([A-Za-z0-9_.]+):/.exec(line);
      if (m?.[1]) scripts.push(m[1]);
    }
  }

  return { manifest, dir, scripts, dependencies };
}

const LOCKFILE_NAMES = new Set<string>([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'go.sum',
]);

/** Load and parse all supported manifests and lockfiles discovered during crawling. */
export async function loadManifests(metaFiles: CrawledFile[]): Promise<RepoManifests> {
  const packages: PackageJsonInfo[] = [];
  const tsConfigs: TsConfigInfo[] = [];
  const goMods: GoModInfo[] = [];
  const pythonManifests: PythonManifestInfo[] = [];
  const lockfiles: string[] = [];
  const allDependencies: DeclaredDependency[] = [];

  for (const file of metaFiles) {
    const base = posix.basename(file.relativePath);
    if (LOCKFILE_NAMES.has(base)) {
      lockfiles.push(file.relativePath);
      continue;
    }

    let content: string;
    try {
      content = await readFile(file.absolutePath, 'utf8');
    } catch {
      continue;
    }

    if (base === 'package.json') {
      const info = parsePackageJson(file.relativePath, content);
      if (info) {
        packages.push(info);
        allDependencies.push(...info.dependencies);
      }
    } else if (base === 'tsconfig.json') {
      const info = parseTsConfig(file.relativePath, content);
      if (info) tsConfigs.push(info);
    } else if (base === 'go.mod') {
      const info = parseGoModContent(file.relativePath, content);
      goMods.push(info);
      allDependencies.push(...info.dependencies);
    } else if (base === 'requirements.txt') {
      const info = parseRequirementsTxt(file.relativePath, content);
      pythonManifests.push(info);
      allDependencies.push(...info.dependencies);
    } else if (base === 'pyproject.toml') {
      const info = parsePyProjectToml(file.relativePath, content);
      pythonManifests.push(info);
      allDependencies.push(...info.dependencies);
    }
  }

  return { packages, tsConfigs, goMods, pythonManifests, lockfiles, allDependencies };
}
