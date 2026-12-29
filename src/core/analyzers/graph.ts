import { posix } from 'node:path';
import type { ParsedFile } from '../analyzers/types.js';
import type { CircularDependency, DependencyEdge, GraphNode, GraphReport } from '../types.js';
import type { ModuleResolver } from '../resolver.js';
import { topDirectory } from '../../utils/paths.js';

export interface FileMeta {
  relativePath: string;
  bytes: number;
  parsed: ParsedFile;
  hotspotScore: number;
  isDead: boolean;
  isEntrypoint: boolean;
}

/** Tarjan's Strongly Connected Components algorithm — O(V + E). */
function findStronglyConnectedComponents(nodes: string[], adj: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  function strongConnect(v: string): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        const lowV = lowlink.get(v) ?? 0;
        const lowW = lowlink.get(w) ?? 0;
        lowlink.set(v, Math.min(lowV, lowW));
      } else if (onStack.has(w)) {
        const lowV = lowlink.get(v) ?? 0;
        const idxW = indices.get(w) ?? 0;
        lowlink.set(v, Math.min(lowV, idxW));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      while (stack.length > 0) {
        const w = stack.pop();
        if (!w) break;
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      scc.sort();
      sccs.push(scc);
    }
  }

  for (const node of [...nodes].sort()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return sccs;
}

/** Reconstruct a clean shortest representative cycle path inside an SCC via BFS. */
function findRepresentativeCycle(scc: string[], adj: Map<string, string[]>): string[] {
  const sccSet = new Set(scc);
  const start = scc[0];
  if (!start) return [];

  // BFS from start's neighbors inside SCC back to start
  const queue: string[][] = [];
  const visited = new Set<string>();

  for (const next of (adj.get(start) ?? []).sort()) {
    if (!sccSet.has(next)) continue;
    if (next === start) return [start, start];
    queue.push([start, next]);
    visited.add(next);
  }

  while (queue.length > 0) {
    const path = queue.shift();
    if (!path) break;
    const current = path[path.length - 1];
    if (!current || path.length > 16) continue;

    for (const next of (adj.get(current) ?? []).sort()) {
      if (!sccSet.has(next)) continue;
      if (next === start) {
        return [...path, start];
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }

  // Fallback for very deep SCCs
  return [...scc.slice(0, 12), start];
}

function computeBlastRadius(node: string, revAdj: Map<string, string[]>): number {
  const visited = new Set<string>([node]);
  const queue = [node];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) break;
    for (const dep of revAdj.get(cur) ?? []) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  }
  return visited.size - 1;
}

export interface BuiltEdges {
  edges: DependencyEdge[];
  adj: Map<string, string[]>;
  revAdj: Map<string, string[]>;
  edgeTypeMap: Map<string, boolean>; // "from->to" => isAllTypeOnly
  externalImports: Map<string, Set<string>>; // ecosystem package => files importing it
}

/** Resolve all file imports into deduplicated directed graph edges. */
export function buildDependencyEdges(files: ParsedFile[], resolver: ModuleResolver): BuiltEdges {
  const edges: DependencyEdge[] = [];
  const adj = new Map<string, Set<string>>();
  const revAdj = new Map<string, Set<string>>();
  const edgeKeySet = new Set<string>();
  const edgeTypeMap = new Map<string, boolean>();
  const externalImports = new Map<string, Set<string>>();

  for (const file of files) {
    adj.set(file.relativePath, new Set());
    revAdj.set(file.relativePath, new Set());
  }

  for (const file of files) {
    for (const imp of file.imports) {
      const resolved = resolver.resolve(file.relativePath, imp.source, file.language);
      if (resolved.kind === 'external' && resolved.packageName) {
        const set = externalImports.get(resolved.packageName) ?? new Set<string>();
        set.add(file.relativePath);
        externalImports.set(resolved.packageName, set);
        continue;
      }
      if (resolved.kind !== 'internal') continue;

      for (const target of resolved.targets) {
        // Ignore Go same-package resolution self-edges, while catching explicit self-imports (a -> a) in TS/JS/Python.
        if (target === file.relativePath && file.language === 'go') continue;
        if (!adj.has(target)) continue;

        const pairKey = `${file.relativePath}->${target}`;
        const prevAllTypeOnly = edgeTypeMap.get(pairKey);
        if (prevAllTypeOnly === undefined) {
          edgeTypeMap.set(pairKey, imp.isTypeOnly);
        } else {
          edgeTypeMap.set(pairKey, prevAllTypeOnly && imp.isTypeOnly);
        }

        adj.get(file.relativePath)?.add(target);
        revAdj.get(target)?.add(file.relativePath);

        const edgeKey = `${pairKey}:${imp.kind}`;
        if (!edgeKeySet.has(edgeKey)) {
          edgeKeySet.add(edgeKey);
          edges.push({
            from: file.relativePath,
            to: target,
            kind: imp.kind,
            line: imp.line,
            isCircular: false,
          });
        }
      }
    }
  }

  const adjArr = new Map<string, string[]>();
  const revArr = new Map<string, string[]>();
  for (const [k, v] of adj) adjArr.set(k, [...v].sort());
  for (const [k, v] of revAdj) revArr.set(k, [...v].sort());

  return { edges, adj: adjArr, revAdj: revArr, edgeTypeMap, externalImports };
}

/** Build the complete GraphReport including circular dependencies, coupling, and hubs. */
export function analyzeDependencyGraph(fileMetas: FileMeta[], built: BuiltEdges): GraphReport {
  const nodeIds = fileMetas.map((m) => m.relativePath).sort();
  const sccs = findStronglyConnectedComponents(nodeIds, built.adj);

  const cycleNodes = new Set<string>();
  const circularPairKeys = new Set<string>();
  const cycles: CircularDependency[] = [];

  for (const scc of sccs) {
    const single = scc[0];
    const isSelfLoop =
      scc.length === 1 && single !== undefined && (built.adj.get(single) ?? []).includes(single);
    if (scc.length < 2 && !isSelfLoop) continue;
    const sccSet = new Set(scc);
    for (const member of scc) cycleNodes.add(member);

    let allTypeOnly = true;
    for (const u of scc) {
      for (const v of built.adj.get(u) ?? []) {
        if (sccSet.has(v)) {
          circularPairKeys.add(`${u}->${v}`);
          if (built.edgeTypeMap.get(`${u}->${v}`) === false) {
            allTypeOnly = false;
          }
        }
      }
    }

    const repPath = findRepresentativeCycle(scc, built.adj);
    cycles.push({
      id: `cycle-${cycles.length + 1}`,
      files: repPath,
      isTypeOnly: allTypeOnly,
      severity: allTypeOnly ? 'low' : scc.length >= 3 ? 'high' : 'medium',
      sccSize: scc.length,
    });
  }

  // Sort cycles: runtime high-severity larger SCCs first
  cycles.sort((a, b) => {
    if (a.isTypeOnly !== b.isTypeOnly) return a.isTypeOnly ? 1 : -1;
    return b.sccSize - a.sccSize;
  });

  const markedEdges: DependencyEdge[] = built.edges.map((edge) => ({
    ...edge,
    isCircular: circularPairKeys.has(`${edge.from}->${edge.to}`),
  }));

  let orphanCount = 0;
  const nodes: GraphNode[] = fileMetas.map((meta) => {
    const fanIn = built.revAdj.get(meta.relativePath)?.length ?? 0;
    const fanOut = built.adj.get(meta.relativePath)?.length ?? 0;
    const instability = fanIn + fanOut > 0 ? Number((fanOut / (fanIn + fanOut)).toFixed(2)) : 0;
    const blastRadius = computeBlastRadius(meta.relativePath, built.revAdj);
    if (fanIn === 0 && fanOut === 0 && !meta.isEntrypoint && !meta.parsed.isTestFile) {
      orphanCount += 1;
    }

    return {
      id: meta.relativePath,
      label: posix.basename(meta.relativePath),
      directory: topDirectory(meta.relativePath),
      language: meta.parsed.language,
      bytes: meta.bytes,
      lines: meta.parsed.lines.code,
      fanIn,
      fanOut,
      instability,
      blastRadius,
      complexity: meta.parsed.cyclomaticComplexity,
      hotspotScore: meta.hotspotScore,
      inCycle: cycleNodes.has(meta.relativePath),
      isDead: meta.isDead,
      isEntrypoint: meta.isEntrypoint,
      isTest: meta.parsed.isTestFile,
      exportsCount: meta.parsed.exports.length,
    };
  });

  const hubs = [...nodes]
    .filter((n) => n.fanIn >= 2 || n.fanOut >= 4)
    .sort(
      (a, b) => b.blastRadius * 2 + b.fanIn + b.fanOut - (a.blastRadius * 2 + a.fanIn + a.fanOut),
    )
    .slice(0, 10)
    .map((n) => ({
      file: n.id,
      fanIn: n.fanIn,
      fanOut: n.fanOut,
      blastRadius: n.blastRadius,
    }));

  return {
    nodes,
    edges: markedEdges,
    cycles,
    hubs,
    orphanCount,
  };
}
