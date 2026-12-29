import { posix } from 'node:path';
import type { ParsedFile } from '../analyzers/types.js';
import type { DeadCodeReport, UnusedDependency, UnusedExport, UnusedFile } from '../types.js';
import type { RepoManifests } from '../manifests.js';
import type { ModuleResolver } from '../resolver.js';
import type { BuiltEdges } from './graph.js';
import { matchesAnyGlob } from '../../utils/glob.js';

const IMPLICIT_NPM_DEV_DEPS = new Set<string>([
  'typescript',
  'prettier',
  'eslint',
  'vitest',
  'jest',
  'mocha',
  'tsup',
  'esbuild',
  'vite',
  'tailwindcss',
  'postcss',
  'autoprefixer',
  'tsx',
  'ts-node',
  'nodemon',
  'husky',
  'lint-staged',
  'rimraf',
  'cross-env',
  'concurrently',
  'turbo',
  'typedoc',
  'storybook',
  'playwright',
  'cypress',
]);

const IMPLICIT_PY_DEPS = new Set<string>([
  'pytest',
  'mypy',
  'ruff',
  'black',
  'flake8',
  'isort',
  'gunicorn',
  'uvicorn',
  'wheel',
  'setuptools',
  'pip',
]);

function normalizeManifestPath(dir: string, target: string): string {
  const cleaned = target.replace(/^\.\//, '');
  return posix.normalize(dir ? posix.join(dir, cleaned) : cleaned).replace(/^\.\//, '');
}

function mapDistEntryToSource(rel: string, fileSet: Set<string>): string | null {
  if (fileSet.has(rel)) return rel;
  const withoutDist = rel.replace(/^(?:dist|build|out)\//, 'src/');
  const stem = withoutDist.replace(/\.(?:[cm]?js|d\.[cm]?ts)$/, '');
  for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']) {
    if (fileSet.has(`${stem}${ext}`)) return `${stem}${ext}`;
  }
  const altStem = rel.replace(/^(?:dist|build|out)\//, '').replace(/\.(?:[cm]?js|d\.[cm]?ts)$/, '');
  for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
    if (fileSet.has(`${altStem}${ext}`)) return `${altStem}${ext}`;
  }
  return null;
}

/** Detect repository entrypoints across JS/TS, Python, Go, manifests, and user config. */
export function detectEntrypoints(
  files: ParsedFile[],
  manifests: RepoManifests,
  configEntrypoints: string[],
): Set<string> {
  const entrypoints = new Set<string>();
  const fileSet = new Set(files.map((f) => f.relativePath));

  // Explicit config entrypoints
  if (configEntrypoints.length > 0) {
    for (const file of files) {
      if (matchesAnyGlob(file.relativePath, configEntrypoints)) {
        entrypoints.add(file.relativePath);
      }
    }
  }

  // Manifest-declared entrypoints (package.json)
  for (const pkg of manifests.packages) {
    const candidates = [pkg.main, pkg.module, pkg.types, ...pkg.bin, ...pkg.exportsTargets].filter(
      (x): x is string => Boolean(x),
    );

    for (const target of candidates) {
      const normalized = normalizeManifestPath(pkg.dir, target);
      const mapped = mapDistEntryToSource(normalized, fileSet);
      if (mapped) entrypoints.add(mapped);
    }

    // Check scripts referencing `.js/.ts/.mjs/.py` files directly
    const scriptBlob = Object.values(pkg.scripts).join(' ');
    for (const file of files) {
      if (scriptBlob.includes(file.relativePath)) {
        entrypoints.add(file.relativePath);
      }
    }
  }

  // Python `[project.scripts]` targets
  for (const pm of manifests.pythonManifests) {
    for (const modPath of pm.scripts) {
      const rel = `${modPath.replace(/\./g, '/')}.py`;
      if (fileSet.has(rel)) entrypoints.add(rel);
      if (fileSet.has(`src/${rel}`)) entrypoints.add(`src/${rel}`);
    }
  }

  // Convention-based entrypoints & test files
  for (const file of files) {
    if (file.isEntrypointHint || file.isTestFile) {
      entrypoints.add(file.relativePath);
    }
    if (file.relativePath.endsWith('.d.ts')) {
      entrypoints.add(file.relativePath);
    }
    if (file.relativePath.startsWith('scripts/') || file.relativePath.startsWith('bin/')) {
      entrypoints.add(file.relativePath);
    }
  }

  return entrypoints;
}

/** Find unused files, unused exports (barrel-aware), and unused dependencies with confidence scores. */
export function analyzeDeadCode(
  files: ParsedFile[],
  sizeMap: Map<string, number>,
  manifests: RepoManifests,
  resolver: ModuleResolver,
  built: BuiltEdges,
  entrypoints: Set<string>,
  minConfidence = 50,
): DeadCodeReport {
  const fileByPath = new Map(files.map((f) => [f.relativePath, f]));

  // 1. Reachability BFS from entrypoints for unused file detection
  const reachable = new Set<string>();
  const queue = [...entrypoints];
  for (const ep of entrypoints) reachable.add(ep);

  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) break;
    for (const target of built.adj.get(cur) ?? []) {
      if (!reachable.has(target)) {
        reachable.add(target);
        queue.push(target);
      }
    }
  }

  // Go files in the same package share symbols without explicit imports; if any file
  // in a Go package directory is reachable, mark sibling files in that package reachable.
  const reachableGoDirs = new Set<string>();
  for (const file of reachable) {
    if (file.endsWith('.go')) reachableGoDirs.add(posix.dirname(file));
  }
  for (const file of files) {
    if (
      file.language === 'go' &&
      !file.isTestFile &&
      reachableGoDirs.has(posix.dirname(file.relativePath))
    ) {
      reachable.add(file.relativePath);
    }
  }

  const unusedFiles: UnusedFile[] = [];
  for (const file of files) {
    if (reachable.has(file.relativePath)) continue;
    const fanIn = built.revAdj.get(file.relativePath)?.length ?? 0;

    // Confidence scoring
    let confidence = fanIn === 0 ? 92 : 78;
    let reason =
      fanIn === 0
        ? 'No file imports this module and it is not reachable from any detected entrypoint.'
        : 'Only imported by other unreachable files (dead subgraph).';

    if (/(?:^|\/)(?:types|interfaces|constants|config|schema)\./.test(file.relativePath)) {
      confidence -= 10;
    }
    if (
      file.language === 'python' &&
      file.exports.length > 0 &&
      /\/(?:handlers|views|models|tasks|routes)\.py$/.test(file.relativePath)
    ) {
      confidence -= 25;
      reason = 'May be loaded dynamically by a framework (e.g. Django/Flask/Celery).';
    }
    if (file.exports.length === 0 && file.imports.length > 0) {
      // Side-effect-only scripts could be loaded externally
      confidence -= 22;
      reason = 'Unreferenced side-effect module; verify it is not executed dynamically or via CLI.';
    }

    confidence = Math.max(0, Math.min(100, confidence));
    if (confidence >= minConfidence) {
      unusedFiles.push({
        file: file.relativePath,
        language: file.language,
        bytes: sizeMap.get(file.relativePath) ?? 0,
        lines: file.lines.code,
        confidence,
        reason,
      });
    }
  }
  unusedFiles.sort((a, b) => b.confidence - a.confidence || b.lines - a.lines);

  // 2. Unused exports (barrel-aware propagation)
  // Track which exported symbol names are used on each target file.
  const usedExportsByFile = new Map<string, Set<string>>();
  const wholeModuleUsed = new Set<string>(); // Files imported with `*` where individual members aren't narrowed

  function markUsed(targetFile: string, name: string): void {
    const set = usedExportsByFile.get(targetFile) ?? new Set<string>();
    set.add(name);
    usedExportsByFile.set(targetFile, set);
  }

  for (const importer of files) {
    const refSet = new Set(importer.references);
    const memberSet = new Set(importer.memberAccesses);

    for (const imp of importer.imports) {
      const resolved = resolver.resolve(importer.relativePath, imp.source, importer.language);
      if (resolved.kind !== 'internal') continue;
      if (imp.kind === 're-export') continue; // Handled via barrel propagation pass below

      for (const target of resolved.targets) {
        if (target === importer.relativePath) continue;

        if (imp.kind === 'dynamic' || imp.isSideEffect) {
          wholeModuleUsed.add(target);
          continue;
        }

        for (const spec of imp.specifiers) {
          if (spec.importedName === '*') {
            if (spec.localName === '*' || spec.localName === '.') {
              wholeModuleUsed.add(target);
              continue;
            }
            // Check `alias.symbol` member accesses in importer
            const prefix = `${spec.localName}.`;
            let foundSpecific = false;
            for (const access of memberSet) {
              if (access.startsWith(prefix)) {
                markUsed(target, access.slice(prefix.length));
                foundSpecific = true;
              }
            }
            // If namespace object was referenced standalone (e.g. passed to a function), keep all exports alive
            if (!foundSpecific && refSet.has(spec.localName)) {
              wholeModuleUsed.add(target);
            }
          } else {
            markUsed(target, spec.importedName);
          }
        }
      }
    }
  }

  // Barrel file propagation (`export * from './x'`, `export { a as b } from './x'`).
  // Repeat to fixed point (bounded to prevent infinite loops on circular re-exports).
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const file of files) {
      const fileUsed = usedExportsByFile.get(file.relativePath);
      const isWholeUsed =
        wholeModuleUsed.has(file.relativePath) || entrypoints.has(file.relativePath);

      for (const reExp of file.reExports) {
        const resolved = resolver.resolve(file.relativePath, reExp.source, file.language);
        if (resolved.kind !== 'internal') continue;

        for (const target of resolved.targets) {
          if (reExp.exportAll) {
            if (reExp.namespaceAlias) {
              if (isWholeUsed || fileUsed?.has(reExp.namespaceAlias)) {
                if (!wholeModuleUsed.has(target)) {
                  wholeModuleUsed.add(target);
                  changed = true;
                }
              }
            } else if (isWholeUsed) {
              if (!wholeModuleUsed.has(target)) {
                wholeModuleUsed.add(target);
                changed = true;
              }
            } else if (fileUsed) {
              const targetFile = fileByPath.get(target);
              const targetSet = usedExportsByFile.get(target) ?? new Set<string>();
              for (const sym of fileUsed) {
                const matches = !targetFile || targetFile.exports.some((e) => e.name === sym);
                if (matches && !targetSet.has(sym)) {
                  targetSet.add(sym);
                  usedExportsByFile.set(target, targetSet);
                  changed = true;
                }
              }
            }
          } else {
            for (const spec of reExp.specifiers) {
              if (isWholeUsed || fileUsed?.has(spec.exportedName)) {
                const targetSet = usedExportsByFile.get(target) ?? new Set<string>();
                if (!targetSet.has(spec.localName)) {
                  targetSet.add(spec.localName);
                  usedExportsByFile.set(target, targetSet);
                  changed = true;
                }
              }
            }
          }
        }
      }
    }
    if (!changed) break;
  }

  // Go package-level member access: check `pkgName.ExportedName` across all files importing the package
  const goExportUsed = new Set<string>();
  for (const importer of files) {
    if (importer.language !== 'go') continue;
    for (const access of importer.memberAccesses) {
      const dot = access.indexOf('.');
      if (dot > 0) goExportUsed.add(access.slice(dot + 1));
    }
  }

  const unusedFileSet = new Set(unusedFiles.map((f) => f.file));
  const unusedExports: UnusedExport[] = [];

  for (const file of files) {
    // Public entrypoint exports form the package API; skip to avoid noise.
    if (entrypoints.has(file.relativePath) || file.isTestFile) continue;
    // Skip files already flagged as completely unused so findings stay crisp.
    if (unusedFileSet.has(file.relativePath)) continue;
    if (wholeModuleUsed.has(file.relativePath)) continue;

    const used = usedExportsByFile.get(file.relativePath);
    const localRefs = new Set(file.references);

    for (const exp of file.exports) {
      if (exp.kind === 're-export') continue;
      if (used?.has(exp.name)) continue;
      if (file.language === 'go' && goExportUsed.has(exp.name)) continue;

      const usedInternally = exp.localName !== 'default' && localRefs.has(exp.localName);
      let confidence = usedInternally ? 88 : 84;
      let reason = usedInternally
        ? 'Exported symbol is only referenced inside its own file; consider removing `export`.'
        : 'No other module imports this exported symbol.';

      if (exp.isTypeOnly) {
        confidence -= 18;
        reason = usedInternally
          ? 'Exported type is only used internally; consider making it file-local.'
          : 'Exported type has no detected external consumers.';
      }
      if (exp.isDefault) {
        confidence -= 8;
      }
      if (file.language === 'go' && exp.kind === 'method') {
        // Go methods may satisfy interfaces implicitly!
        confidence -= 40;
        reason = 'Exported Go method may implicitly satisfy an interface.';
      }

      confidence = Math.max(0, Math.min(100, confidence));
      if (confidence >= minConfidence) {
        unusedExports.push({
          file: file.relativePath,
          name: exp.name,
          kind: exp.kind,
          line: exp.line,
          isTypeOnly: exp.isTypeOnly,
          usedInternally,
          confidence,
          reason,
        });
      }
    }
  }

  unusedExports.sort((a, b) => b.confidence - a.confidence || a.file.localeCompare(b.file));

  // 3. Unused dependencies from manifests
  const unusedDependencies: UnusedDependency[] = [];
  const allScriptsBlob = manifests.packages
    .map((p) => Object.values(p.scripts).join(' '))
    .join(' ');
  const seenDeps = new Set<string>();

  for (const dep of manifests.allDependencies) {
    const manifestDir = posix.dirname(dep.manifest);
    const dedupKey = `${dep.ecosystem}:${manifestDir}:${dep.name}`;
    if (seenDeps.has(dedupKey)) continue;
    seenDeps.add(dedupKey);

    if (dep.section === 'peerDependencies' || dep.section === 'optionalDependencies') continue;

    if (dep.ecosystem === 'npm') {
      if (dep.name.startsWith('@types/')) {
        // Match `@types/foo` against whether `foo` is used or imported
        const basePkg = dep.name.slice(7).replace('__', '/');
        if (basePkg === 'node' || built.externalImports.has(basePkg)) continue;
      }
      if (built.externalImports.has(dep.name)) continue;

      // Check if invoked inside package.json scripts
      const scriptHit = new RegExp(
        `(?:^|[\\s/&|;])${dep.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[\\s/])`,
      ).test(allScriptsBlob);
      if (scriptHit) continue;

      if (
        dep.section === 'devDependencies' &&
        (IMPLICIT_NPM_DEV_DEPS.has(dep.name) ||
          dep.name.startsWith('eslint-') ||
          dep.name.startsWith('@eslint/') ||
          dep.name.startsWith('@typescript-eslint/') ||
          dep.name.startsWith('@tailwindcss/') ||
          dep.name.startsWith('@vitest/') ||
          dep.name.endsWith('-loader') ||
          dep.name.endsWith('-plugin'))
      ) {
        continue;
      }

      const confidence = dep.section === 'dependencies' ? 88 : 65;
      if (confidence >= minConfidence) {
        unusedDependencies.push({
          name: dep.name,
          manifest: dep.manifest,
          ecosystem: 'npm',
          section: dep.section,
          version: dep.version,
          confidence,
          reason:
            dep.section === 'dependencies'
              ? 'Listed in runtime dependencies, but no source file imports it.'
              : 'Listed in devDependencies, but not referenced in imports or npm scripts.',
        });
      }
    } else if (dep.ecosystem === 'python') {
      if (built.externalImports.has(dep.name)) continue;
      // Handle packages whose import name differs slightly (e.g. pillow -> PIL, pyyaml -> yaml, scikit-learn -> sklearn)
      const pyAliases: Record<string, string> = {
        pillow: 'pil',
        pyyaml: 'yaml',
        'scikit-learn': 'sklearn',
        beautifulsoup4: 'bs4',
        'python-dotenv': 'dotenv',
        'opencv-python': 'cv2',
      };
      const alias = pyAliases[dep.name];
      if (alias && built.externalImports.has(alias)) continue;
      if (IMPLICIT_PY_DEPS.has(dep.name)) continue;

      const confidence = 76;
      if (confidence >= minConfidence) {
        unusedDependencies.push({
          name: dep.name,
          manifest: dep.manifest,
          ecosystem: 'python',
          section: dep.section,
          version: dep.version,
          confidence,
          reason: 'Listed in Python manifest, but no module import matched this package.',
        });
      }
    } else if (dep.ecosystem === 'go') {
      if (built.externalImports.has(dep.name)) continue;
      const confidence = 80;
      if (confidence >= minConfidence) {
        unusedDependencies.push({
          name: dep.name,
          manifest: dep.manifest,
          ecosystem: 'go',
          section: dep.section,
          version: dep.version,
          confidence,
          reason: 'Direct requirement in go.mod is not imported by any scanned Go file.',
        });
      }
    }
  }

  return {
    entrypoints: [...entrypoints].sort(),
    unusedFiles,
    unusedExports,
    unusedDependencies,
  };
}
