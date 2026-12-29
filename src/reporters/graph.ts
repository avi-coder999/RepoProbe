import type { ScanReport } from '../core/types.js';

export type GraphExportFormat = 'dot' | 'mermaid' | 'json' | 'terminal';

function escapeDot(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function mermaidId(file: string, index: number): string {
  const safe = file.replace(/[^A-Za-z0-9_]/g, '_');
  return `N${index}_${safe.slice(-24)}`;
}

/** Export dependency graph as Graphviz DOT. */
export function renderGraphDot(report: ScanReport, cyclesOnly = false): string {
  const edges = cyclesOnly ? report.graph.edges.filter((e) => e.isCircular) : report.graph.edges;
  const activeNodes = new Set<string>();
  for (const e of edges) {
    activeNodes.add(e.from);
    activeNodes.add(e.to);
  }
  const nodes = cyclesOnly
    ? report.graph.nodes.filter((n) => activeNodes.has(n.id))
    : report.graph.nodes;

  const lines = [
    'digraph RepoProbe {',
    '  rankdir=LR;',
    '  graph [fontname="Helvetica", bgcolor="#0f172a", pad="0.4"];',
    '  node [shape=box, style="rounded,filled", fontname="Helvetica", fontsize=10, color="#334155", fillcolor="#1e293b", fontcolor="#f1f5f9"];',
    '  edge [color="#64748b", arrowsize=0.7];',
  ];

  for (const node of nodes) {
    const attrs: string[] = [`label="${escapeDot(node.id)}"`];
    if (node.inCycle) {
      attrs.push('fillcolor="#7f1d1d"', 'color="#ef4444"');
    } else if (node.isDead) {
      attrs.push('fillcolor="#422006"', 'color="#f59e0b"');
    } else if (node.isEntrypoint) {
      attrs.push('fillcolor="#064e3b"', 'color="#10b981"');
    }
    lines.push(`  "${escapeDot(node.id)}" [${attrs.join(', ')}];`);
  }

  for (const edge of edges) {
    const attrs: string[] = [];
    if (edge.isCircular) attrs.push('color="#ef4444"', 'penwidth=2.0');
    else if (edge.kind === 'type-only') attrs.push('style="dashed"', 'color="#818cf8"');
    else if (edge.kind === 'dynamic') attrs.push('style="dotted"', 'color="#38bdf8"');
    lines.push(
      `  "${escapeDot(edge.from)}" -> "${escapeDot(edge.to)}"${attrs.length ? ` [${attrs.join(', ')}]` : ''};`,
    );
  }

  lines.push('}');
  return lines.join('\n');
}

/** Export dependency graph as a Mermaid flowchart ready for GitHub READMEs and PRs. */
export function renderGraphMermaid(report: ScanReport, cyclesOnly = false): string {
  const edges = cyclesOnly ? report.graph.edges.filter((e) => e.isCircular) : report.graph.edges;
  const activeNodes = new Set<string>();
  for (const e of edges) {
    activeNodes.add(e.from);
    activeNodes.add(e.to);
  }
  const nodes = (
    cyclesOnly ? report.graph.nodes.filter((n) => activeNodes.has(n.id)) : report.graph.nodes
  ).slice(0, 80);

  const idMap = new Map<string, string>();
  nodes.forEach((n, idx) => idMap.set(n.id, mermaidId(n.id, idx)));

  const lines = [
    'flowchart LR',
    '  classDef cycle fill:#7f1d1d,stroke:#ef4444,color:#fef2f2,stroke-width:2px',
    '  classDef dead fill:#422006,stroke:#f59e0b,color:#fffbeb',
    '  classDef entry fill:#064e3b,stroke:#10b981,color:#ecfdf5',
  ];

  for (const n of nodes) {
    const id = idMap.get(n.id);
    if (!id) continue;
    const label = n.id.replace(/"/g, "'");
    let cls = '';
    if (n.inCycle) cls = ':::cycle';
    else if (n.isDead) cls = ':::dead';
    else if (n.isEntrypoint) cls = ':::entry';
    lines.push(`  ${id}["${label}"]${cls}`);
  }

  for (const edge of edges) {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from || !to) continue;
    const arrow = edge.isCircular ? '==>' : edge.kind === 'type-only' ? '-.->' : '-->';
    lines.push(`  ${from} ${arrow} ${to}`);
  }

  return lines.join('\n');
}

/** Export dependency graph in DOT, Mermaid, JSON, or compact terminal format. */
export function renderGraphOutput(
  report: ScanReport,
  format: GraphExportFormat,
  cyclesOnly = false,
): string {
  if (format === 'dot') return renderGraphDot(report, cyclesOnly);
  if (format === 'mermaid') return renderGraphMermaid(report, cyclesOnly);
  if (format === 'json') {
    const edges = cyclesOnly ? report.graph.edges.filter((e) => e.isCircular) : report.graph.edges;
    const active = new Set<string>();
    edges.forEach((e) => {
      active.add(e.from);
      active.add(e.to);
    });
    const nodes = cyclesOnly
      ? report.graph.nodes.filter((n) => active.has(n.id))
      : report.graph.nodes;
    return JSON.stringify(
      { nodes, edges, cycles: report.graph.cycles, hubs: report.graph.hubs },
      null,
      2,
    );
  }

  // Terminal summary
  const lines: string[] = [];
  lines.push(`Dependency Graph Summary — ${report.projectName}`);
  lines.push(
    `Nodes: ${report.graph.nodes.length} | Edges: ${report.graph.edges.length} | Cycles: ${report.graph.cycles.length} | Orphans: ${report.graph.orphanCount}`,
  );
  lines.push('');

  if (report.graph.cycles.length === 0) {
    lines.push('No circular dependencies detected.');
  } else {
    lines.push('Circular Dependencies:');
    for (const cycle of report.graph.cycles) {
      lines.push(
        `  [${cycle.isTypeOnly ? 'type-only' : 'runtime'}, ${cycle.sccSize} modules] ${cycle.files.join(' -> ')}`,
      );
    }
  }

  if (!cyclesOnly && report.graph.hubs.length > 0) {
    lines.push('');
    lines.push('Top Architectural Hubs:');
    for (const hub of report.graph.hubs.slice(0, 8)) {
      lines.push(
        `  ${hub.file}  (fan-in: ${hub.fanIn}, fan-out: ${hub.fanOut}, blast radius: ${hub.blastRadius})`,
      );
    }
  }

  return lines.join('\n');
}
