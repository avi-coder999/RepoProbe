import type { ScanReport } from '../../core/types.js';
import type { PackResult } from '../pack.js';
import { escapeHtml } from '../../utils/paths.js';
import { DASHBOARD_CLIENT_JS } from './client.js';

/** Safely embed JSON inside a `<script type="application/json">` tag without XSS breakouts. */
export function safeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildDashboardHtml(
  report: ScanReport,
  css: string,
  packMd: PackResult,
  packXml: PackResult,
): string {
  const safeReport = {
    ...report,
    rootDir: '.',
    packFiles: undefined,
  };
  const payload = safeJsonForHtml({
    report: safeReport,
    packMd,
    packXml,
  });

  const title = escapeHtml(
    `RepoProbe — ${report.projectName} (${report.score.overall}/100 ${report.score.grade})`,
  );
  const safeName = escapeHtml(report.projectName);
  const generated = escapeHtml(report.generatedAt.replace('T', ' ').slice(0, 19) + ' UTC');

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>${css}</style>
</head>
<body class="bg-slate-950 text-slate-100 font-sans antialiased min-h-screen rp-grid-bg">
  <div class="max-w-7xl mx-auto px-4 sm:px-6 py-6">
    <!-- Header -->
    <header class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-800/80 mb-5">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400 to-emerald-500 flex items-center justify-center shadow-lg shadow-cyan-500/20">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#020617" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
          </svg>
        </div>
        <div>
          <div class="flex items-center gap-2">
            <h1 class="text-lg font-bold tracking-tight text-white">RepoProbe</h1>
            <span class="px-2 py-0.5 text-[11px] font-mono rounded-full bg-slate-800 text-slate-300 border border-slate-700">v${escapeHtml(report.toolVersion)}</span>
          </div>
          <p class="text-xs text-slate-400">${safeName} &middot; Scanned ${generated} &middot; ${report.stats.durationMs} ms</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <button id="btn-dl-json" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 transition cursor-pointer">Export JSON</button>
        <button id="btn-theme" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 transition cursor-pointer">Light</button>
      </div>
    </header>

    <!-- Navigation Tabs -->
    <nav class="flex items-center gap-2 overflow-x-auto pb-2 mb-5 rp-scrollbar" aria-label="Dashboard sections">
      <button data-tab="overview" class="px-3.5 py-2 text-sm font-medium rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 whitespace-nowrap transition cursor-pointer">Overview</button>
      <button data-tab="graph" class="px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer">Dependency Graph (${report.graph.cycles.length} cycles)</button>
      <button data-tab="deadcode" class="px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer">Dead Code (${report.deadCode.unusedFiles.length + report.deadCode.unusedExports.length + report.deadCode.unusedDependencies.length})</button>
      <button data-tab="bloat" class="px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer">Hotspots &amp; Bloat</button>
      <button data-tab="security" class="px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer">Security (${report.security.findings.length})</button>
      <button data-tab="pack" class="px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer">AI Context Pack</button>
    </nav>

    <!-- Overview Panel -->
    <section data-panel="overview">
      <div id="overview-content"></div>
    </section>

    <!-- Dependency Graph Panel -->
    <section data-panel="graph" class="hidden">
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 mb-4">
        <div class="flex flex-wrap items-center gap-3 mb-3">
          <input id="g-search" type="text" placeholder="Filter modules..." class="px-3 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-48" />
          <select id="g-color" class="px-2.5 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-200">
            <option value="status">Color: Status</option>
            <option value="language">Color: Language</option>
            <option value="folder">Color: Folder</option>
            <option value="risk">Color: Risk</option>
          </select>
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer"><input id="g-cycles" type="checkbox" class="accent-rose-500" /> Cycles only</label>
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer"><input id="g-dead" type="checkbox" class="accent-amber-500" /> Dead only</label>
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer"><input id="g-labels" type="checkbox" checked class="accent-cyan-500" /> Labels</label>
          <div class="ml-auto flex items-center gap-2">
            <button id="g-reset" class="px-2.5 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-300 cursor-pointer">Fit</button>
            <button id="g-svg" class="px-2.5 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-300 cursor-pointer">SVG</button>
            <button id="g-png" class="px-2.5 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-300 cursor-pointer">PNG</button>
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="lg:col-span-9 rounded-xl border border-slate-800 overflow-hidden bg-slate-950 relative" style="height:520px">
            <canvas id="dep-canvas" class="block w-full h-full"></canvas>
          </div>
          <div class="lg:col-span-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 overflow-auto rp-scrollbar" style="max-height:520px">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Module Inspector</h3>
            <div id="graph-inspector"><div class="text-xs text-slate-400">Click any node in the graph to inspect coupling, complexity, exports, and dependencies.</div></div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-4 mt-3 text-[11px] text-slate-400">
          <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-rose-500"></span>Circular Cycle</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span>Unused File</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>Entrypoint</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-sky-400"></span>Module</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-violet-400"></span>Test</span>
          <span class="ml-auto">Drag background to pan &middot; Scroll to zoom &middot; Drag nodes to reposition</span>
        </div>
      </div>
      <div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 class="text-sm font-semibold mb-2">Circular Dependencies (click to highlight)</h3>
        <div id="cycles-list" class="space-y-2"></div>
      </div>
    </section>

    <!-- Dead Code Panel -->
    <section data-panel="deadcode" class="hidden">
      <div class="flex flex-wrap items-center gap-4 mb-4 p-4 rounded-xl border border-slate-800 bg-slate-900/70">
        <input id="dc-search" type="text" placeholder="Search files, symbols, or dependencies..." class="px-3 py-1.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-72" />
        <label class="inline-flex items-center gap-2 text-xs text-slate-300">
          <span>Min confidence: <strong id="dc-conf-val" class="text-cyan-300">50%</strong></span>
          <input id="dc-conf" type="range" min="0" max="95" step="5" value="50" class="accent-cyan-500" />
        </label>
      </div>
      <div id="deadcode-content"></div>
    </section>

    <!-- Bloat Panel -->
    <section data-panel="bloat" class="hidden">
      <div id="bloat-content"></div>
    </section>

    <!-- Security Panel -->
    <section data-panel="security" class="hidden">
      <div id="security-content"></div>
    </section>

    <!-- AI Context Pack Panel -->
    <section data-panel="pack" class="hidden">
      <div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <button id="pack-fmt-md" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 cursor-pointer">Markdown</button>
          <button id="pack-fmt-xml" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-800 text-slate-400 cursor-pointer">XML</button>
          <span id="pack-meta" class="text-xs text-slate-400 ml-2"></span>
          <div class="ml-auto flex items-center gap-2">
            <button id="pack-copy" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 cursor-pointer">Copy</button>
            <button id="pack-dl" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 text-slate-200 cursor-pointer">Download</button>
          </div>
        </div>
        <pre id="pack-preview" class="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 overflow-auto max-h-[600px] rp-scrollbar whitespace-pre-wrap break-words"></pre>
      </div>
    </section>

    <footer class="mt-8 pt-4 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
      <span>Generated offline by <strong>RepoProbe</strong> v${escapeHtml(report.toolVersion)} &middot; Zero data left your machine</span>
      <span>MIT License</span>
    </footer>
  </div>

  <script type="application/json" id="repoprobe-data">${payload}</script>
  <script>${DASHBOARD_CLIENT_JS}</script>
</body>
</html>`;
}
