import type { ParsedFile } from '../analyzers/types.js';
import type {
  AssetBloatFinding,
  BloatReport,
  DuplicateDependencyGroup,
  FileHotspot,
  HeavyPackageFinding,
} from '../types.js';
import type { RepoManifests } from '../manifests.js';
import type { ThresholdConfig } from '../../utils/config.js';
import { DUPLICATE_PACKAGE_GROUPS, HEAVY_NPM_PACKAGES } from '../data/heavyPackages.js';
import type { BuiltEdges } from './graph.js';

const LARGE_ASSET_BYTES = 500 * 1024; // 500 KB

function computeHotspotScore(
  parsed: ParsedFile,
  bytes: number,
  fanIn: number,
  fanOut: number,
  maxFnComplexity: number,
  thresholds: ThresholdConfig,
): number {
  const lineRatio = Math.min(1.5, parsed.lines.code / Math.max(1, thresholds.maxFileLines));
  const sizeRatio = Math.min(1.5, bytes / Math.max(1, thresholds.maxFileBytes));
  const compRatio = Math.min(
    1.5,
    Math.max(
      maxFnComplexity / Math.max(1, thresholds.maxComplexity),
      parsed.cyclomaticComplexity / Math.max(1, thresholds.maxComplexity * 4),
    ),
  );
  const couplingRatio = Math.min(1.5, (fanIn * 1.1 + fanOut * 0.9) / 14);
  const nestingRatio = Math.min(1.2, parsed.maxNestingDepth / 6);

  const raw =
    lineRatio * 24 + sizeRatio * 14 + compRatio * 30 + couplingRatio * 20 + nestingRatio * 12;

  return Math.round(Math.max(0, Math.min(100, raw)));
}

/** Analyze bundle/file bloat, complexity hotspots, heavy deps, duplicates, and large assets. */
export function analyzeBloat(
  parsedFiles: ParsedFile[],
  sizeMap: Map<string, number>,
  assetFiles: Array<{ relativePath: string; size: number }>,
  manifests: RepoManifests,
  built: BuiltEdges,
  thresholds: ThresholdConfig,
): BloatReport {
  let totalSourceBytes = 0;
  const hotspots: FileHotspot[] = [];

  for (const file of parsedFiles) {
    const bytes = sizeMap.get(file.relativePath) ?? 0;
    totalSourceBytes += bytes;
    const fanIn = built.revAdj.get(file.relativePath)?.length ?? 0;
    const fanOut = built.adj.get(file.relativePath)?.length ?? 0;
    const maxFnComplexity = file.functions.reduce(
      (max, fn) => (fn.complexity > max ? fn.complexity : max),
      1,
    );
    const score = computeHotspotScore(file, bytes, fanIn, fanOut, maxFnComplexity, thresholds);

    const longestFn = file.functions.reduce<{ name: string; line: number; lines: number } | null>(
      (best, fn) => {
        if (!best || fn.lines > best.lines) {
          return { name: fn.name, line: fn.line, lines: fn.lines };
        }
        return best;
      },
      null,
    );

    const flags: string[] = [];
    if (file.lines.code > thresholds.maxFileLines) flags.push('oversized-lines');
    if (bytes > thresholds.maxFileBytes) flags.push('oversized-bytes');
    if (
      maxFnComplexity > thresholds.maxComplexity ||
      file.cyclomaticComplexity > thresholds.maxComplexity * 4
    ) {
      flags.push('high-complexity');
    }
    if (file.maxNestingDepth >= 5) flags.push('deep-nesting');
    if (longestFn && longestFn.lines > thresholds.maxFunctionLines) flags.push('long-function');
    if (fanOut >= 12) flags.push('high-coupling');
    if (file.anyCount >= 5) flags.push('excessive-any');

    hotspots.push({
      file: file.relativePath,
      language: file.language,
      bytes,
      lines: file.lines,
      cyclomaticComplexity: file.cyclomaticComplexity,
      maxNestingDepth: file.maxNestingDepth,
      longestFunction: longestFn,
      fanIn,
      fanOut,
      hotspotScore: score,
      flags,
    });
  }

  hotspots.sort((a, b) => b.hotspotScore - a.hotspotScore || b.bytes - a.bytes);

  // Heavy npm packages
  const heavyPackages: HeavyPackageFinding[] = [];
  const seenHeavy = new Set<string>();
  const runtimeDepsByPkg = new Set<string>();

  for (const dep of manifests.allDependencies) {
    if (dep.ecosystem !== 'npm') continue;
    runtimeDepsByPkg.add(dep.name);
    if (dep.section === 'devDependencies') continue;
    const entry = HEAVY_NPM_PACKAGES[dep.name];
    if (entry && !seenHeavy.has(dep.name)) {
      seenHeavy.add(dep.name);
      heavyPackages.push({
        name: dep.name,
        version: dep.version,
        manifest: dep.manifest,
        estimatedGzipKb: entry.estimatedGzipKb,
        alternative: entry.alternative,
        reason: entry.reason,
      });
    }
  }
  heavyPackages.sort((a, b) => b.estimatedGzipKb - a.estimatedGzipKb);

  // Duplicate / overlapping dependency groups
  const duplicateGroups: DuplicateDependencyGroup[] = [];
  for (const group of DUPLICATE_PACKAGE_GROUPS) {
    const matched = group.packages.filter((p) => runtimeDepsByPkg.has(p));
    if (matched.length >= 2) {
      duplicateGroups.push({
        purpose: group.purpose,
        packages: matched,
        recommendation: group.recommendation,
      });
    }
  }

  // Large static assets
  let totalAssetBytes = 0;
  const largeAssets: AssetBloatFinding[] = [];
  for (const asset of assetFiles) {
    totalAssetBytes += asset.size;
    if (asset.size >= LARGE_ASSET_BYTES) {
      let reason = 'Large non-source file committed to repository.';
      if (/\.(?:png|jpe?g|gif|bmp|tiff)$/i.test(asset.relativePath)) {
        reason = 'Large uncompressed image; consider WebP/AVIF compression or CDN hosting.';
      } else if (/\.(?:zip|tar|gz|7z|rar|dmg|exe|bin)$/i.test(asset.relativePath)) {
        reason = 'Archive or binary committed to repository; consider Git LFS or release assets.';
      } else if (/\.(?:mp4|mov|webm|avi)$/i.test(asset.relativePath)) {
        reason = 'Large media file in repo; consider external object storage or streaming CDN.';
      }
      largeAssets.push({ file: asset.relativePath, bytes: asset.size, reason });
    }
  }
  largeAssets.sort((a, b) => b.bytes - a.bytes);

  return {
    hotspots,
    heavyPackages,
    duplicateGroups,
    largeAssets,
    totalSourceBytes,
    totalAssetBytes,
  };
}
