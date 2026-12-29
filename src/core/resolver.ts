import { posix } from 'node:path';
import type { LanguageId } from './analyzers/types.js';
import { isGoStdlib, isNodeBuiltin, isPythonStdlib } from './data/stdlib.js';
import type { GoModInfo, RepoManifests } from './manifests.js';
import { toPosix } from '../utils/paths.js';

export type ResolvedImportKind = 'internal' | 'external' | 'builtin' | 'unresolved';

export interface ResolvedImport {
  kind: ResolvedImportKind;
  /** Target POSIX relative file path(s) for internal imports (multiple for Go packages). */
  targets: string[];
  /** Normalized external package name (e.g. `@scope/pkg`, `lodash`, `requests`, `github.com/gin-gonic/gin`). */
  packageName?: string;
}

const JS_TS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts'];
const JS_TO_TS_MAP: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.js', '.jsx'],
  '.jsx': ['.tsx', '.jsx'],
  '.mjs': ['.mts', '.mjs'],
  '.cjs': ['.cts', '.cjs'],
};

function normalizeExternalNpm(source: string): string {
  const parts = source.split('/');
  if (source.startsWith('@') && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] ?? source;
}

function normalizePythonPackageName(raw: string): string {
  const top = raw.split('.')[0] ?? raw;
  return top.toLowerCase().replace(/[-_.]+/g, '-');
}

function matchTsPathPattern(source: string, pattern: string, targets: string[]): string[] | null {
  const starIdx = pattern.indexOf('*');
  if (starIdx === -1) {
    if (source === pattern) return targets;
    return null;
  }
  const prefix = pattern.slice(0, starIdx);
  const suffix = pattern.slice(starIdx + 1);
  if (source.startsWith(prefix) && source.endsWith(suffix)) {
    const matched = source.slice(prefix.length, source.length - suffix.length);
    return targets.map((t) => t.replace('*', matched));
  }
  return null;
}

export class ModuleResolver {
  private readonly fileSet: Set<string>;
  private readonly manifests: RepoManifests;
  /** Map from POSIX directory path to Go source files (non-test first) in that package directory. */
  private readonly goFilesByDir = new Map<string, string[]>();

  constructor(allCodeFiles: string[], manifests: RepoManifests) {
    this.fileSet = new Set(allCodeFiles.map((f) => toPosix(f)));
    this.manifests = manifests;

    for (const file of this.fileSet) {
      if (file.endsWith('.go') && !file.endsWith('_test.go')) {
        const dir = posix.dirname(file);
        const list = this.goFilesByDir.get(dir) ?? [];
        list.push(file);
        this.goFilesByDir.set(dir, list);
      }
    }
    for (const list of this.goFilesByDir.values()) {
      list.sort();
    }
  }

  resolve(fromFile: string, source: string, language: LanguageId): ResolvedImport {
    if (language === 'python') return this.resolvePython(fromFile, source);
    if (language === 'go') return this.resolveGo(fromFile, source);
    return this.resolveJsTs(fromFile, source);
  }

  private tryResolveJsFile(candidateBase: string): string | null {
    const clean = posix.normalize(candidateBase).replace(/^\.\//, '');
    if (this.fileSet.has(clean)) return clean;

    // Modern ESM TypeScript imports write `./foo.js` while source is `./foo.ts`.
    const ext = posix.extname(clean).toLowerCase();
    const mapped = JS_TO_TS_MAP[ext];
    if (mapped) {
      const stem = clean.slice(0, -ext.length);
      for (const candidateExt of mapped) {
        const candidate = `${stem}${candidateExt}`;
        if (this.fileSet.has(candidate)) return candidate;
      }
    }

    for (const candidateExt of JS_TS_EXTS) {
      const withExt = `${clean}${candidateExt}`;
      if (this.fileSet.has(withExt)) return withExt;
    }

    for (const candidateExt of JS_TS_EXTS) {
      const indexFile = posix.join(clean, `index${candidateExt}`);
      if (this.fileSet.has(indexFile)) return indexFile;
    }

    return null;
  }

  private findClosestTsConfigs(fromFile: string) {
    const fromDir = posix.dirname(fromFile);
    return [...this.manifests.tsConfigs]
      .filter((tc) => tc.dir === '' || fromDir === tc.dir || fromDir.startsWith(`${tc.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length);
  }

  private findClosestPackageJson(fromFile: string) {
    const fromDir = posix.dirname(fromFile);
    return [...this.manifests.packages]
      .filter((pkg) => pkg.dir === '' || fromDir === pkg.dir || fromDir.startsWith(`${pkg.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }

  private resolveJsTs(fromFile: string, source: string): ResolvedImport {
    // Strip query/hash fragments (e.g. Vite `./file?raw`)
    const cleanSource = source.split(/[?#]/)[0] ?? source;
    if (!cleanSource) return { kind: 'unresolved', targets: [] };

    if (isNodeBuiltin(cleanSource)) {
      return { kind: 'builtin', targets: [] };
    }

    const fromDir = posix.dirname(fromFile);

    // Relative import
    if (
      cleanSource.startsWith('./') ||
      cleanSource.startsWith('../') ||
      cleanSource === '.' ||
      cleanSource === '..'
    ) {
      const target = this.tryResolveJsFile(posix.join(fromDir, cleanSource));
      return target ? { kind: 'internal', targets: [target] } : { kind: 'unresolved', targets: [] };
    }

    // Root-relative import `/src/...`
    if (cleanSource.startsWith('/')) {
      const target = this.tryResolveJsFile(cleanSource.slice(1));
      return target ? { kind: 'internal', targets: [target] } : { kind: 'unresolved', targets: [] };
    }

    // package.json subpath `#imports`
    if (cleanSource.startsWith('#')) {
      const pkg = this.findClosestPackageJson(fromFile);
      if (pkg) {
        for (const [alias, rawTarget] of Object.entries(pkg.importsMap)) {
          const matches = matchTsPathPattern(cleanSource, alias, [rawTarget]);
          if (matches?.[0]) {
            const candidate = pkg.dir ? posix.join(pkg.dir, matches[0]) : matches[0];
            const resolved = this.tryResolveJsFile(candidate);
            if (resolved) return { kind: 'internal', targets: [resolved] };
          }
        }
      }
      return { kind: 'unresolved', targets: [] };
    }

    // tsconfig.json `paths` and `baseUrl`
    for (const tc of this.findClosestTsConfigs(fromFile)) {
      const baseDir = tc.baseUrl ? (tc.dir ? posix.join(tc.dir, tc.baseUrl) : tc.baseUrl) : tc.dir;
      for (const [pattern, rawTargets] of Object.entries(tc.paths)) {
        const mapped = matchTsPathPattern(cleanSource, pattern, rawTargets);
        if (!mapped) continue;
        for (const rel of mapped) {
          const candidate = baseDir ? posix.join(baseDir, rel) : rel;
          const resolved = this.tryResolveJsFile(candidate);
          if (resolved) return { kind: 'internal', targets: [resolved] };
        }
      }
      if (tc.baseUrl) {
        const resolved = this.tryResolveJsFile(
          baseDir ? posix.join(baseDir, cleanSource) : cleanSource,
        );
        if (resolved) return { kind: 'internal', targets: [resolved] };
      }
    }

    // Workspace internal package check
    const extName = normalizeExternalNpm(cleanSource);
    for (const pkg of this.manifests.packages) {
      if (pkg.name && (cleanSource === pkg.name || cleanSource.startsWith(`${pkg.name}/`))) {
        const subPath =
          cleanSource === pkg.name
            ? (pkg.main ?? 'src/index')
            : cleanSource.slice(pkg.name.length + 1);
        const resolved = this.tryResolveJsFile(pkg.dir ? posix.join(pkg.dir, subPath) : subPath);
        if (resolved) return { kind: 'internal', targets: [resolved] };
      }
    }

    return { kind: 'external', targets: [], packageName: extName };
  }

  private tryResolvePythonModule(baseDir: string, moduleDotted: string): string | null {
    const relMod = moduleDotted ? moduleDotted.replace(/\./g, '/') : '';
    const joined = relMod ? (baseDir ? posix.join(baseDir, relMod) : relMod) : baseDir;
    const normalized = posix.normalize(joined).replace(/^\.\//, '');

    if (normalized && this.fileSet.has(`${normalized}.py`)) return `${normalized}.py`;
    if (normalized && this.fileSet.has(`${normalized}.pyi`)) return `${normalized}.pyi`;
    const initPy = normalized ? `${normalized}/__init__.py` : '__init__.py';
    if (this.fileSet.has(initPy)) return initPy;
    return null;
  }

  private resolvePython(fromFile: string, source: string): ResolvedImport {
    // Relative import: `.foo`, `..bar`, `.`
    if (source.startsWith('.')) {
      const dotMatch = /^(\.+)(.*)$/.exec(source);
      const level = dotMatch?.[1]?.length ?? 1;
      const rest = dotMatch?.[2] ?? '';
      let dir = posix.dirname(fromFile);
      for (let i = 1; i < level; i++) {
        dir = posix.dirname(dir);
      }
      if (dir === '.') dir = '';
      const resolved = this.tryResolvePythonModule(dir, rest);
      return resolved
        ? { kind: 'internal', targets: [resolved] }
        : { kind: 'unresolved', targets: [] };
    }

    if (isPythonStdlib(source)) {
      return { kind: 'builtin', targets: [] };
    }

    // Check internal modules relative to repo root, `src/`, manifest roots (monorepos), and importing file dir
    const searchBases = ['', 'src'];
    for (const pm of this.manifests.pythonManifests) {
      if (pm.dir) {
        searchBases.push(pm.dir, posix.join(pm.dir, 'src'));
      }
    }
    const fromDir = posix.dirname(fromFile);
    if (fromDir !== '.') searchBases.push(fromDir);

    const uniqueBases = [...new Set(searchBases)];
    for (const base of uniqueBases) {
      const resolved = this.tryResolvePythonModule(base, source);
      if (resolved) return { kind: 'internal', targets: [resolved] };
    }

    return {
      kind: 'external',
      targets: [],
      packageName: normalizePythonPackageName(source),
    };
  }

  private findClosestGoMod(fromFile: string): GoModInfo | undefined {
    const fromDir = posix.dirname(fromFile);
    return [...this.manifests.goMods]
      .filter((gm) => gm.dir === '' || fromDir === gm.dir || fromDir.startsWith(`${gm.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }

  private resolveGo(fromFile: string, source: string): ResolvedImport {
    if (isGoStdlib(source)) {
      return { kind: 'builtin', targets: [] };
    }

    const goMod = this.findClosestGoMod(fromFile);
    if (goMod && goMod.modulePath) {
      if (source === goMod.modulePath || source.startsWith(`${goMod.modulePath}/`)) {
        const subDir = source === goMod.modulePath ? '' : source.slice(goMod.modulePath.length + 1);
        const targetDir = goMod.dir
          ? subDir
            ? posix.join(goMod.dir, subDir)
            : goMod.dir
          : subDir || '.';
        const files = this.goFilesByDir.get(targetDir);
        if (files && files.length > 0) {
          return { kind: 'internal', targets: [files[0] as string] };
        }
        return { kind: 'unresolved', targets: [] };
      }
      // Check local `replace` directives pointing to relative paths
      for (const rep of goMod.replaces) {
        if (
          rep.from &&
          rep.to.startsWith('.') &&
          (source === rep.from || source.startsWith(`${rep.from}/`))
        ) {
          const base = goMod.dir ? posix.join(goMod.dir, rep.to) : rep.to;
          const rest = source === rep.from ? '' : source.slice(rep.from.length + 1);
          const targetDir = posix.normalize(rest ? posix.join(base, rest) : base);
          const files = this.goFilesByDir.get(targetDir);
          if (files && files.length > 0) {
            return { kind: 'internal', targets: [files[0] as string] };
          }
        }
      }
    }

    // Match Go dependency prefix cleanly
    let pkgName = source;
    if (goMod) {
      for (const dep of goMod.dependencies) {
        if (source === dep.name || source.startsWith(`${dep.name}/`)) {
          pkgName = dep.name;
          break;
        }
      }
    }

    return { kind: 'external', targets: [], packageName: pkgName };
  }
}
