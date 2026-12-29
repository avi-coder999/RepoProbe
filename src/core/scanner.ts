import { readFile, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { defaultRegistry, type AnalyzerRegistry } from './analyzers/registry.js';
import type { LanguageId, ParsedFile } from './analyzers/types.js';
import { analyzeBloat } from './analyzers/bloat.js';
import { analyzeDeadCode, detectEntrypoints } from './analyzers/deadCode.js';
import { analyzeDependencyGraph, buildDependencyEdges } from './analyzers/graph.js';
import { analyzeSecurity } from './analyzers/security.js';
import { crawlRepository, isBinaryBuffer } from './crawler.js';
import { loadManifests } from './manifests.js';
import { ModuleResolver } from './resolver.js';
import { buildIssuesList, calculateHealthScore, evaluateGate } from './scorer.js';
import type { FileSummaryForPack, LanguageSummary, ScanReport } from './types.js';
import { AnalysisCache, hashContent } from '../utils/cache.js';
import { loadConfig, type RepoProbeConfig, type ThresholdConfig } from '../utils/config.js';
import { getVersion } from '../utils/version.js';

export interface ScanProgressEvent {
  phase: 'crawl' | 'parse' | 'analyze' | 'done';
  completed?: number;
  total?: number;
  message: string;
}

export interface ScanOptions {
  /** Path to explicit config file. */
  configPath?: string;
  /** Override cache enablement. */
  cache?: boolean;
  /** Override cache directory. */
  cacheDir?: string;
  /** Extra ignore globs merged with config. */
  ignore?: string[];
  /** Override threshold fields (e.g. from CLI flags). */
  thresholds?: Partial<ThresholdConfig>;
  /** Opt in to online OSV.dev vulnerability lookups. */
  online?: boolean;
  /** Registry override (useful for testing custom language analyzers). */
  registry?: AnalyzerRegistry;
  /** Optional progress callback for terminal UI spinner/bar. */
  onProgress?: (event: ScanProgressEvent) => void;
}

function detectProjectName(
  rootDir: string,
  manifests: Awaited<ReturnType<typeof loadManifests>>,
): string {
  const rootPkg = manifests.packages.find((p) => p.dir === '');
  if (rootPkg?.name) return rootPkg.name;
  const rootGo = manifests.goMods.find((g) => g.dir === '');
  if (rootGo?.modulePath) return rootGo.modulePath.split('/').pop() ?? basename(rootDir);
  return basename(rootDir) || 'repository';
}

function mergeThresholds(
  base: ThresholdConfig,
  overrides?: Partial<ThresholdConfig>,
): ThresholdConfig {
  if (!overrides) return base;
  return {
    minScore: overrides.minScore ?? base.minScore,
    maxCycles: overrides.maxCycles ?? base.maxCycles,
    maxUnusedFiles:
      overrides.maxUnusedFiles !== undefined ? overrides.maxUnusedFiles : base.maxUnusedFiles,
    maxUnusedExports:
      overrides.maxUnusedExports !== undefined ? overrides.maxUnusedExports : base.maxUnusedExports,
    maxFileLines: overrides.maxFileLines ?? base.maxFileLines,
    maxFileBytes: overrides.maxFileBytes ?? base.maxFileBytes,
    maxComplexity: overrides.maxComplexity ?? base.maxComplexity,
    maxFunctionLines: overrides.maxFunctionLines ?? base.maxFunctionLines,
    minDeadCodeConfidence: overrides.minDeadCodeConfidence ?? base.minDeadCodeConfidence,
    failOn: overrides.failOn ?? base.failOn,
  };
}

/** Run a complete RepoProbe scan against `targetDir`. */
export async function scanRepository(
  targetDir: string,
  options: ScanOptions = {},
): Promise<ScanReport> {
  const startTime = performance.now();
  const rootDir = resolve(targetDir);

  // Verify root directory exists
  const rootStat = await stat(rootDir).catch(() => null);
  if (!rootStat || !rootStat.isDirectory()) {
    throw new Error(`Target path is not an accessible directory: ${rootDir}`);
  }

  const { config: loadedConfig, source: configSource } = await loadConfig(
    rootDir,
    options.configPath,
  );
  const config: RepoProbeConfig = {
    ...loadedConfig,
    ignore: [...loadedConfig.ignore, ...(options.ignore ?? [])],
    cache: options.cache !== undefined ? options.cache : loadedConfig.cache,
    cacheDir: options.cacheDir ?? loadedConfig.cacheDir,
    thresholds: mergeThresholds(loadedConfig.thresholds, options.thresholds),
  };

  const registry = options.registry ?? defaultRegistry;

  options.onProgress?.({ phase: 'crawl', message: 'Crawling repository files...' });
  const crawl = await crawlRepository({
    rootDir,
    ignoreGlobs: config.ignore,
  });

  const manifests = await loadManifests(crawl.metaFiles);
  const projectName = detectProjectName(rootDir, manifests);

  const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
  // Separate supported code files from static assets
  const codeFiles = [];
  const assetFiles: Array<{ relativePath: string; size: number }> = [];
  let skippedOversized = 0;
  for (const file of crawl.files) {
    if (registry.getForFile(file.relativePath)) {
      if (file.size > MAX_SOURCE_BYTES) {
        skippedOversized += 1;
        assetFiles.push({ relativePath: file.relativePath, size: file.size });
      } else {
        codeFiles.push(file);
      }
    } else {
      assetFiles.push({ relativePath: file.relativePath, size: file.size });
    }
  }

  // Load incremental cache if enabled (invalidates automatically when config changes)
  const configFingerprint = hashContent(JSON.stringify(config)).slice(0, 16);
  const resolvedCacheDir = resolve(rootDir, config.cacheDir);
  const cache = config.cache ? new AnalysisCache(resolvedCacheDir, configFingerprint) : null;
  if (cache) {
    await cache.load();
  }

  const parsedFiles: ParsedFile[] = [];
  const sizeMap = new Map<string, number>();
  const sourceContents: Array<{
    relativePath: string;
    language: LanguageId;
    content: string;
    isTestFile: boolean;
  }> = [];
  const validCacheKeys = new Set<string>();
  let skippedBinary = 0;

  options.onProgress?.({
    phase: 'parse',
    completed: 0,
    total: codeFiles.length,
    message: `Parsing ${codeFiles.length} source files...`,
  });

  // Process files in bounded concurrent batches for fast I/O without exhausting file descriptors
  const CONCURRENCY = 24;
  for (let i = 0; i < codeFiles.length; i += CONCURRENCY) {
    const batch = codeFiles.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (file) => {
        const analyzer = registry.getForFile(file.relativePath);
        if (!analyzer) return;

        sizeMap.set(file.relativePath, file.size);
        validCacheKeys.add(file.relativePath);

        // Even on cache hit, we read raw text only for lightweight security sink/secret check if needed;
        // wait: read content in parallel for security scan only if small (<2MB), OR store safe skip on cache hit.
        // Actually reading text files is super fast; skipping AST parsing is the major speedup!
        // Still, for true sub-second repeat scans, if stat matches cache AND we skip re-parsing AST, let's check both.
        const cachedByStat = cache?.getByStat(file.relativePath, file.size, file.mtimeMs) ?? null;
        if (cachedByStat) {
          parsedFiles.push(cachedByStat);
          if (file.size <= 512 * 1024) {
            const raw = await readFile(file.absolutePath, 'utf8').catch(() => null);
            if (raw !== null) {
              sourceContents.push({
                relativePath: file.relativePath,
                language: cachedByStat.language,
                content: raw,
                isTestFile: cachedByStat.isTestFile,
              });
            }
          }
          return;
        }

        const buffer = await readFile(file.absolutePath).catch(() => null);
        if (!buffer) return;
        if (isBinaryBuffer(buffer)) {
          skippedBinary += 1;
          return;
        }
        const content = buffer.toString('utf8');
        const hash = hashContent(content);

        const cachedByHash =
          cache?.getByHash(file.relativePath, file.size, file.mtimeMs, hash) ?? null;
        if (cachedByHash) {
          parsedFiles.push(cachedByHash);
          if (file.size <= 512 * 1024) {
            sourceContents.push({
              relativePath: file.relativePath,
              language: cachedByHash.language,
              content,
              isTestFile: cachedByHash.isTestFile,
            });
          }
          return;
        }

        const parsed = analyzer.analyze(file.relativePath, content);
        cache?.set(file.relativePath, file.size, file.mtimeMs, hash, parsed);
        parsedFiles.push(parsed);
        if (file.size <= 512 * 1024) {
          sourceContents.push({
            relativePath: file.relativePath,
            language: parsed.language,
            content,
            isTestFile: parsed.isTestFile,
          });
        }
      }),
    );

    options.onProgress?.({
      phase: 'parse',
      completed: Math.min(i + CONCURRENCY, codeFiles.length),
      total: codeFiles.length,
      message: `Parsing ${Math.min(i + CONCURRENCY, codeFiles.length)}/${codeFiles.length} source files...`,
    });
  }

  // Deterministic ordering across parallel reads
  parsedFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  sourceContents.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  if (cache) {
    cache.prune(validCacheKeys);
    await cache.save();
  }

  options.onProgress?.({
    phase: 'analyze',
    message: 'Running dependency, dead-code, bloat & security analysis...',
  });

  const allCodePaths = parsedFiles.map((f) => f.relativePath);
  const resolver = new ModuleResolver(allCodePaths, manifests);
  const builtEdges = buildDependencyEdges(parsedFiles, resolver);
  const entrypoints = detectEntrypoints(parsedFiles, manifests, config.entrypoints);

  const deadCode = analyzeDeadCode(
    parsedFiles,
    sizeMap,
    manifests,
    resolver,
    builtEdges,
    entrypoints,
    config.thresholds.minDeadCodeConfidence,
  );

  const bloat = analyzeBloat(
    parsedFiles,
    sizeMap,
    assetFiles,
    manifests,
    builtEdges,
    config.thresholds,
  );

  const security = await analyzeSecurity({
    manifests,
    sensitiveFiles: crawl.sensitiveFiles,
    sourceContents,
    online: options.online,
  });

  const hotspotScoreMap = new Map(bloat.hotspots.map((h) => [h.file, h.hotspotScore]));
  const deadFileSet = new Set(deadCode.unusedFiles.map((f) => f.file));

  const graph = analyzeDependencyGraph(
    parsedFiles.map((parsed) => ({
      relativePath: parsed.relativePath,
      bytes: sizeMap.get(parsed.relativePath) ?? 0,
      parsed,
      hotspotScore: hotspotScoreMap.get(parsed.relativePath) ?? 0,
      isDead: deadFileSet.has(parsed.relativePath),
      isEntrypoint: entrypoints.has(parsed.relativePath),
    })),
    builtEdges,
  );

  const score = calculateHealthScore({
    totalFiles: parsedFiles.length,
    graph,
    deadCode,
    bloat,
    security,
    thresholds: config.thresholds,
  });

  const issues = buildIssuesList(graph, deadCode, bloat, security, config.thresholds, config.rules);
  const gate = evaluateGate(score, graph, deadCode, issues, config.thresholds);

  // Aggregate language breakdown & totals
  let totalLines = 0;
  let codeLines = 0;
  let commentLines = 0;
  let blankLines = 0;
  let totalBytes = 0;
  let todoCount = 0;
  const langTotals = new Map<
    LanguageId,
    { files: number; codeLines: number; totalLines: number; bytes: number }
  >();

  for (const file of parsedFiles) {
    const bytes = sizeMap.get(file.relativePath) ?? 0;
    totalLines += file.lines.total;
    codeLines += file.lines.code;
    commentLines += file.lines.comment;
    blankLines += file.lines.blank;
    totalBytes += bytes;
    todoCount += file.todoCount;

    const bucket = langTotals.get(file.language) ?? {
      files: 0,
      codeLines: 0,
      totalLines: 0,
      bytes: 0,
    };
    bucket.files += 1;
    bucket.codeLines += file.lines.code;
    bucket.totalLines += file.lines.total;
    bucket.bytes += bytes;
    langTotals.set(file.language, bucket);
  }

  const languages: LanguageSummary[] = [...langTotals.entries()]
    .map(([language, stats]) => ({
      language,
      ...stats,
      percentage: codeLines > 0 ? Number(((stats.codeLines / codeLines) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.codeLines - a.codeLines);

  const packFiles: FileSummaryForPack[] = parsedFiles.map((file) => ({
    relativePath: file.relativePath,
    language: file.language,
    lines: file.lines.code,
    bytes: sizeMap.get(file.relativePath) ?? 0,
    fanIn: builtEdges.revAdj.get(file.relativePath)?.length ?? 0,
    fanOut: builtEdges.adj.get(file.relativePath)?.length ?? 0,
    isEntrypoint: entrypoints.has(file.relativePath),
    isTest: file.isTestFile,
    exports: file.exports,
    imports: builtEdges.adj.get(file.relativePath) ?? [],
  }));

  const durationMs = Math.round(performance.now() - startTime);
  options.onProgress?.({ phase: 'done', message: `Scan complete in ${durationMs} ms` });

  // Prevent unused import lint warning on join when unused
  void join;

  return {
    schemaVersion: '1.0.0',
    toolVersion: getVersion(),
    generatedAt: new Date().toISOString(),
    rootDir,
    projectName,
    configSource,
    stats: {
      totalFiles: parsedFiles.length,
      totalLines,
      codeLines,
      commentLines,
      blankLines,
      totalBytes,
      todoCount,
      durationMs,
      cacheHits: cache?.hits ?? 0,
      cacheMisses: cache?.misses ?? parsedFiles.length,
      skippedBinary,
      skippedIgnored: crawl.skippedIgnored,
      skippedOversized,
      skippedSensitiveFiles: [...crawl.sensitiveFiles].sort(),
    },
    languages,
    score,
    graph,
    deadCode,
    bloat,
    security,
    issues,
    gate,
    packFiles,
  };
}
