/**
 * Self-contained browser runtime for the RepoProbe static HTML dashboard.
 * Uses vanilla DOM + HTML5 Canvas (no external CDN dependencies, offline-safe).
 */
export const DASHBOARD_CLIENT_JS = String.raw`(() => {
  const dataEl = document.getElementById('repoprobe-data');
  if (!dataEl) return;
  const DATA = JSON.parse(dataEl.textContent || '{}');

  const esc = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const fmtBytes = (b) => {
    if (b < 1024) return b + ' B';
    const kb = b / 1024;
    if (kb < 1024) return kb.toFixed(kb >= 100 ? 0 : 1) + ' KB';
    return (kb / 1024).toFixed(2) + ' MB';
  };

  const scoreColor = (s) => (s >= 85 ? '#10b981' : s >= 65 ? '#f59e0b' : '#ef4444');
  const sevClass = (sev) => {
    if (sev === 'critical') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    if (sev === 'high') return 'bg-orange-500/20 text-orange-300 border-orange-500/40';
    if (sev === 'medium') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    if (sev === 'low') return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
  };
  const langColor = {
    typescript: '#38bdf8',
    javascript: '#facc15',
    python: '#34d399',
    go: '#22d3ee',
  };
  const folderPalette = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c', '#2dd4bf', '#818cf8'];

  // Theme toggle
  const htmlEl = document.documentElement;
  const themeBtn = document.getElementById('btn-theme');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      htmlEl.classList.toggle('dark');
      const isDark = htmlEl.classList.contains('dark');
      themeBtn.textContent = isDark ? 'Light' : 'Dark';
      if (graphState.initialized) drawGraph();
    });
  }

  // Export full JSON report
  const dlJsonBtn = document.getElementById('btn-dl-json');
  if (dlJsonBtn) {
    dlJsonBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(DATA.report, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = (DATA.report.projectName || 'repoprobe') + '-report.json';
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  // Tabs
  let activeTab = 'overview';
  const tabBtns = Array.from(document.querySelectorAll('[data-tab]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-panel]'));
  function setTab(name) {
    activeTab = name;
    for (const btn of tabBtns) {
      const isActive = btn.getAttribute('data-tab') === name;
      btn.className = isActive
        ? 'px-3.5 py-2 text-sm font-medium rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 whitespace-nowrap transition cursor-pointer'
        : 'px-3.5 py-2 text-sm font-medium rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent whitespace-nowrap transition cursor-pointer';
    }
    for (const panel of tabPanels) {
      panel.classList.toggle('hidden', panel.getAttribute('data-panel') !== name);
    }
    if (name === 'graph') {
      initGraphIfNeeded();
      requestAnimationFrame(() => {
        resizeCanvas();
        drawGraph();
      });
    }
  }
  tabBtns.forEach((btn) => btn.addEventListener('click', () => setTab(btn.getAttribute('data-tab'))));

  // Overview render
  const report = DATA.report;
  const overviewEl = document.getElementById('overview-content');
  if (overviewEl) {
    const r = 64;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - (report.score.overall || 0) / 100);
    const col = scoreColor(report.score.overall || 0);

    const catCards = report.score.categories.map((c) => {
      const cc = scoreColor(c.score);
      const ded = c.deduction > 0 ? '-' + c.deduction + ' pts' : '0 pts';
      const contrib = typeof c.weightedContribution === 'number' ? c.weightedContribution.toFixed(2) : (c.score * c.weight).toFixed(2);
      return '<div class="rounded-xl border border-slate-800 bg-slate-900/70 p-4">' +
        '<div class="flex items-center justify-between mb-2">' +
          '<span class="text-sm font-medium text-slate-200">' + esc(c.label) + '</span>' +
          '<span class="text-xs text-slate-400">' + Math.round(c.weight * 100) + '% wt</span>' +
        '</div>' +
        '<div class="flex items-baseline gap-2 mb-2">' +
          '<span class="text-2xl font-bold" style="color:' + cc + '">' + c.score + '</span>' +
          '<span class="text-xs text-slate-400">/100</span>' +
          '<span class="ml-auto text-[11px] font-mono ' + (c.deduction > 0 ? 'text-amber-300' : 'text-emerald-400') + '">' + ded + ' &middot; +' + contrib + '</span>' +
        '</div>' +
        '<div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden mb-2">' +
          '<div class="h-full rounded-full" style="width:' + c.score + '%;background:' + cc + '"></div>' +
        '</div>' +
        '<p class="text-xs text-slate-400 leading-relaxed">' + esc(c.summary) + '</p>' +
      '</div>';
    }).join('');

    const langBars = report.languages.map((l) => {
      const lc = langColor[l.language] || '#94a3b8';
      return '<div style="width:' + Math.max(l.percentage, 2) + '%;background:' + lc + '" title="' + esc(l.language) + ' ' + l.percentage + '%"></div>';
    }).join('');
    const langLegend = report.languages.map((l) => {
      const lc = langColor[l.language] || '#94a3b8';
      return '<span class="inline-flex items-center gap-1.5 text-xs text-slate-300">' +
        '<span class="w-2.5 h-2.5 rounded-sm" style="background:' + lc + '"></span>' +
        '<span class="capitalize font-medium">' + esc(l.language) + '</span>' +
        '<span class="text-slate-400">' + l.percentage + '% (' + l.files + ' files)</span>' +
      '</span>';
    }).join('');

    const recsHtml = (report.score.recommendations || []).length
      ? report.score.recommendations.map((rec, i) =>
          '<div class="flex items-start gap-3 p-3.5 rounded-xl border border-slate-800 bg-slate-900/60">' +
            '<span class="shrink-0 w-6 h-6 rounded-full bg-cyan-500/15 text-cyan-300 text-xs font-bold flex items-center justify-center">' + (i + 1) + '</span>' +
            '<div class="min-w-0 flex-1">' +
              '<div class="flex flex-wrap items-center gap-2">' +
                '<span class="text-sm font-semibold text-slate-100">' + esc(rec.title) + '</span>' +
                '<span class="px-1.5 py-0.5 text-[10px] uppercase tracking-wider rounded border ' + (rec.impact === 'high' ? 'border-rose-500/40 text-rose-300 bg-rose-500/10' : 'border-amber-500/40 text-amber-300 bg-amber-500/10') + '">' + esc(rec.impact) + ' impact</span>' +
              '</div>' +
              '<p class="text-xs text-slate-400 mt-1">' + esc(rec.detail) + '</p>' +
              (rec.command ? '<code class="inline-block mt-1.5 px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-cyan-300 font-mono">' + esc(rec.command) + '</code>' : '') +
            '</div>' +
          '</div>'
        ).join('')
      : '<div class="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-sm">Repository looks remarkably clean — no major remediation actions needed.</div>';

    overviewEl.innerHTML =
      '<div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">' +
        '<div class="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 flex flex-col items-center justify-center text-center">' +
          '<svg width="160" height="160" viewBox="0 0 160 160" class="mb-2">' +
            '<circle cx="80" cy="80" r="' + r + '" fill="none" stroke="rgba(51,65,85,0.55)" stroke-width="14"/>' +
            '<circle cx="80" cy="80" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="14" stroke-linecap="round" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" transform="rotate(-90 80 80)"/>' +
            '<text x="80" y="76" text-anchor="middle" fill="' + col + '" font-size="38" font-weight="800">' + report.score.overall + '</text>' +
            '<text x="80" y="102" text-anchor="middle" fill="#94a3b8" font-size="14" font-weight="600">Grade ' + esc(report.score.grade) + '</text>' +
          '</svg>' +
          '<div class="text-sm font-medium text-slate-200">Overall Health Score</div>' +
          '<div class="text-xs text-slate-400 mt-1">' + report.stats.totalFiles + ' files &middot; ' + report.stats.codeLines.toLocaleString() + ' code lines &middot; ' + fmtBytes(report.stats.totalBytes) + '</div>' +
        '</div>' +
        '<div class="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">' + catCards + '</div>' +
      '</div>' +
      '<div class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">' +
        kpiCard('Circular Deps', report.graph.cycles.length, report.graph.cycles.length ? 'text-rose-400' : 'text-emerald-400') +
        kpiCard('Unused Files', report.deadCode.unusedFiles.length, report.deadCode.unusedFiles.length ? 'text-amber-400' : 'text-emerald-400') +
        kpiCard('Unused Exports', report.deadCode.unusedExports.length, report.deadCode.unusedExports.length ? 'text-sky-400' : 'text-emerald-400') +
        kpiCard('Unused Deps', report.deadCode.unusedDependencies.length, report.deadCode.unusedDependencies.length ? 'text-amber-400' : 'text-emerald-400') +
        kpiCard('Security Findings', report.security.findings.length, report.security.findings.length ? 'text-rose-400' : 'text-emerald-400') +
      '</div>' +
      '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 mb-6">' +
        '<div class="text-sm font-semibold text-slate-200 mb-3">Language Composition</div>' +
        '<div class="w-full h-3 rounded-full overflow-hidden flex bg-slate-800 mb-3">' + langBars + '</div>' +
        '<div class="flex flex-wrap gap-4">' + langLegend + '</div>' +
      '</div>' +
      '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">' +
        '<div class="text-sm font-semibold text-slate-200 mb-3">Top Recommended Actions</div>' +
        '<div class="space-y-3">' + recsHtml + '</div>' +
      '</div>';
  }

  function kpiCard(label, value, colorCls) {
    return '<div class="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">' +
      '<div class="text-xs text-slate-400">' + esc(label) + '</div>' +
      '<div class="text-2xl font-bold mt-1 ' + colorCls + '">' + value + '</div>' +
    '</div>';
  }

  // Interactive Force-Directed Dependency Graph (Canvas + SVG Export)
  const graphState = {
    initialized: false,
    nodes: [],
    edges: [],
    nodeMap: new Map(),
    folderColors: new Map(),
    camX: 0,
    camY: 0,
    zoom: 1,
    hovered: null,
    selected: null,
    dragging: null,
    panning: false,
    lastMouseX: 0,
    lastMouseY: 0,
    cyclesOnly: false,
    deadOnly: false,
    showLabels: true,
    colorBy: 'status',
    search: '',
    highlightedCycle: null,
  };

  const canvas = document.getElementById('dep-canvas');
  const ctx = canvas ? canvas.getContext('2d') : null;

  function seededRandom(seed) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  function initGraphIfNeeded() {
    if (graphState.initialized || !canvas) return;
    graphState.initialized = true;
    const rng = seededRandom(42);
    const rawNodes = report.graph.nodes || [];
    const rawEdges = report.graph.edges || [];

    const folders = Array.from(new Set(rawNodes.map((n) => n.directory))).sort();
    folders.forEach((f, i) => graphState.folderColors.set(f, folderPalette[i % folderPalette.length]));

    const radius = Math.max(120, Math.sqrt(Math.max(1, rawNodes.length)) * 56);
    graphState.nodes = rawNodes.map((n, i) => {
      const angle = (i / Math.max(1, rawNodes.length)) * Math.PI * 2;
      const jitter = (rng() - 0.5) * 40;
      return {
        ...n,
        x: Math.cos(angle) * radius + jitter,
        y: Math.sin(angle) * radius + jitter,
        vx: 0,
        vy: 0,
        r: Math.max(6, Math.min(20, 6 + n.fanIn * 1.6 + Math.sqrt(n.lines) * 0.12)),
      };
    });
    graphState.nodeMap = new Map(graphState.nodes.map((n) => [n.id, n]));
    graphState.edges = rawEdges
      .map((e) => ({ ...e, s: graphState.nodeMap.get(e.from), t: graphState.nodeMap.get(e.to) }))
      .filter((e) => e.s && e.t);

    // Deterministic force relaxation (fast pre-layout so graph opens settled)
    const nCount = graphState.nodes.length;
    const iters = nCount > 250 ? 35 : 90;
    for (let it = 0; it < iters; it++) {
      const cool = 1 - it / iters;
      // Repulsion
      for (let i = 0; i < nCount; i++) {
        const a = graphState.nodes[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = graphState.nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist2 = dx * dx + dy * dy + 16;
          const force = (3400 / dist2) * cool;
          const dist = Math.sqrt(dist2);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx; a.vy -= fy;
          b.vx += fx; b.vy += fy;
        }
      }
      // Springs
      for (const e of graphState.edges) {
        const dx = e.t.x - e.s.x;
        const dy = e.t.y - e.s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetLen = e.isCircular ? 85 : 120;
        const pull = (dist - targetLen) * 0.045 * cool;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
        e.s.vx += fx; e.s.vy += fy;
        e.t.vx -= fx; e.t.vy -= fy;
      }
      // Gravity & integrate
      for (const n of graphState.nodes) {
        n.vx -= n.x * 0.012 * cool;
        n.vy -= n.y * 0.012 * cool;
        n.vx *= 0.82; n.vy *= 0.82;
        n.x += n.vx; n.y += n.vy;
      }
    }

    fitGraph();
    renderCyclesList();
    wireGraphEvents();
  }

  function visibleGraph() {
    const q = graphState.search.trim().toLowerCase();
    const cycleFilterSet = graphState.highlightedCycle ? new Set(graphState.highlightedCycle) : null;
    const nodes = graphState.nodes.filter((n) => {
      if (graphState.cyclesOnly && !n.inCycle) return false;
      if (graphState.deadOnly && !n.isDead) return false;
      if (q && !n.id.toLowerCase().includes(q)) return false;
      return true;
    });
    const ids = new Set(nodes.map((n) => n.id));
    const edges = graphState.edges.filter((e) => {
      if (!ids.has(e.from) || !ids.has(e.to)) return false;
      if (graphState.cyclesOnly && !e.isCircular) return false;
      return true;
    });
    return { nodes, edges, cycleFilterSet };
  }

  function nodeColor(n) {
    if (graphState.colorBy === 'language') return langColor[n.language] || '#94a3b8';
    if (graphState.colorBy === 'folder') return graphState.folderColors.get(n.directory) || '#38bdf8';
    if (graphState.colorBy === 'risk') {
      if (n.hotspotScore >= 70) return '#ef4444';
      if (n.hotspotScore >= 45) return '#f59e0b';
      return '#10b981';
    }
    if (n.inCycle) return '#ef4444';
    if (n.isDead) return '#f59e0b';
    if (n.isEntrypoint) return '#10b981';
    if (n.isTest) return '#a78bfa';
    return '#38bdf8';
  }

  function resizeCanvas() {
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(300, Math.floor(rect.height * dpr));
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';
  }

  function fitGraph() {
    if (!canvas || graphState.nodes.length === 0) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of graphState.nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const w = (canvas.parentElement?.getBoundingClientRect().width || 800) - 80;
    const h = (canvas.parentElement?.getBoundingClientRect().height || 520) - 80;
    const gw = Math.max(100, maxX - minX);
    const gh = Math.max(100, maxY - minY);
    graphState.zoom = Math.max(0.25, Math.min(2.2, Math.min(w / gw, h / gh)));
    graphState.camX = -(minX + maxX) / 2;
    graphState.camY = -(minY + maxY) / 2;
  }

  function screenToWorld(sx, sy) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (sx - rect.width / 2) / graphState.zoom - graphState.camX,
      y: (sy - rect.height / 2) / graphState.zoom - graphState.camY,
    };
  }

  function drawArrow(x1, y1, x2, y2, targetR, color, width, dashed) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < targetR + 4) return;
    const ux = dx / len;
    const uy = dy / len;
    const ex = x2 - ux * (targetR + 2);
    const ey = y2 - uy * (targetR + 2);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.setLineDash([]);

    const ah = 6;
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - ux * ah - uy * ah * 0.55, ey - uy * ah + ux * ah * 0.55);
    ctx.lineTo(ex - ux * ah + uy * ah * 0.55, ey - uy * ah - ux * ah * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawGraph() {
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    const isDark = htmlEl.classList.contains('dark');
    const { nodes, edges, cycleFilterSet } = visibleGraph();

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDark ? '#020617' : '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    ctx.translate(w / 2, h / 2);
    ctx.scale(graphState.zoom, graphState.zoom);
    ctx.translate(graphState.camX, graphState.camY);

    const focus = graphState.hovered || graphState.selected;
    const neighbors = new Set();
    if (focus) {
      neighbors.add(focus.id);
      for (const e of edges) {
        if (e.from === focus.id) neighbors.add(e.to);
        if (e.to === focus.id) neighbors.add(e.from);
      }
    }

    // Draw edges
    for (const e of edges) {
      const inCycleHighlight = cycleFilterSet && cycleFilterSet.has(e.from) && cycleFilterSet.has(e.to) && e.isCircular;
      const inFocus = focus && (e.from === focus.id || e.to === focus.id);
      let alpha = 0.55;
      if (cycleFilterSet) alpha = inCycleHighlight ? 1 : 0.1;
      else if (focus) alpha = inFocus ? 1 : 0.1;

      ctx.globalAlpha = alpha;
      const col = e.isCircular
        ? '#ef4444'
        : e.kind === 'type-only'
          ? '#818cf8'
          : isDark
            ? '#475569'
            : '#94a3b8';
      drawArrow(e.s.x, e.s.y, e.t.x, e.t.y, e.t.r, col, e.isCircular ? 2.2 : inFocus ? 1.8 : 1.1, e.kind === 'type-only');
    }

    // Draw nodes
    for (const n of nodes) {
      let alpha = 1;
      if (cycleFilterSet) alpha = cycleFilterSet.has(n.id) ? 1 : 0.18;
      else if (focus) alpha = neighbors.has(n.id) ? 1 : 0.2;

      ctx.globalAlpha = alpha;
      const fill = nodeColor(n);
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      const isSel = graphState.selected && graphState.selected.id === n.id;
      const isHov = graphState.hovered && graphState.hovered.id === n.id;
      if (isSel || isHov || n.inCycle) {
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.strokeStyle = isSel ? '#ffffff' : n.inCycle ? '#fca5a5' : '#e2e8f0';
        ctx.stroke();
      }

      if (graphState.showLabels && (nodes.length <= 70 || graphState.zoom >= 0.8 || isHov || isSel || n.inCycle)) {
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
        ctx.fillText(n.label, n.x, n.y + n.r + 13);
      }
    }

    ctx.restore();
  }

  function renderInspector(node) {
    const el = document.getElementById('graph-inspector');
    if (!el) return;
    if (!node) {
      el.innerHTML = '<div class="text-xs text-slate-400">Click any node in the graph to inspect coupling, complexity, exports, and dependencies.</div>';
      return;
    }
    const imports = report.graph.edges.filter((e) => e.from === node.id);
    const dependents = report.graph.edges.filter((e) => e.to === node.id);
    const badges = [];
    if (node.inCycle) badges.push('<span class="px-2 py-0.5 text-[10px] rounded border border-rose-500/40 bg-rose-500/15 text-rose-300">IN CYCLE</span>');
    if (node.isDead) badges.push('<span class="px-2 py-0.5 text-[10px] rounded border border-amber-500/40 bg-amber-500/15 text-amber-300">UNUSED</span>');
    if (node.isEntrypoint) badges.push('<span class="px-2 py-0.5 text-[10px] rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">ENTRY</span>');

    el.innerHTML =
      '<div class="font-mono text-xs font-semibold text-cyan-300 break-all mb-1.5">' + esc(node.id) + '</div>' +
      (badges.length ? '<div class="flex flex-wrap gap-1 mb-3">' + badges.join('') + '</div>' : '') +
      '<div class="grid grid-cols-2 gap-2 text-xs mb-3">' +
        '<div class="p-2 rounded bg-slate-950/70 border border-slate-800"><span class="text-slate-400 block">Lines / Size</span><span class="font-semibold">' + node.lines + 'L / ' + fmtBytes(node.bytes) + '</span></div>' +
        '<div class="p-2 rounded bg-slate-950/70 border border-slate-800"><span class="text-slate-400 block">Complexity</span><span class="font-semibold">' + node.complexity + ' (risk ' + node.hotspotScore + ')</span></div>' +
        '<div class="p-2 rounded bg-slate-950/70 border border-slate-800"><span class="text-slate-400 block">Fan-in / Out</span><span class="font-semibold">' + node.fanIn + ' / ' + node.fanOut + '</span></div>' +
        '<div class="p-2 rounded bg-slate-950/70 border border-slate-800"><span class="text-slate-400 block">Blast Radius</span><span class="font-semibold">' + node.blastRadius + ' files</span></div>' +
      '</div>' +
      '<div class="text-[11px] font-semibold text-slate-300 mb-1">Imports (' + imports.length + ')</div>' +
      '<div class="space-y-1 max-h-28 overflow-auto rp-scrollbar mb-3">' +
        (imports.length ? imports.map((e) => '<button data-jump="' + esc(e.to) + '" class="block w-full text-left font-mono text-[11px] px-2 py-1 rounded hover:bg-slate-800 ' + (e.isCircular ? 'text-rose-300' : 'text-slate-300') + ' truncate cursor-pointer">' + (e.isCircular ? '⟳ ' : '→ ') + esc(e.to) + '</button>').join('') : '<div class="text-[11px] text-slate-500">None</div>') +
      '</div>' +
      '<div class="text-[11px] font-semibold text-slate-300 mb-1">Imported By (' + dependents.length + ')</div>' +
      '<div class="space-y-1 max-h-28 overflow-auto rp-scrollbar">' +
        (dependents.length ? dependents.map((e) => '<button data-jump="' + esc(e.from) + '" class="block w-full text-left font-mono text-[11px] px-2 py-1 rounded hover:bg-slate-800 ' + (e.isCircular ? 'text-rose-300' : 'text-slate-300') + ' truncate cursor-pointer">' + (e.isCircular ? '⟳ ' : '← ') + esc(e.from) + '</button>').join('') : '<div class="text-[11px] text-slate-500">None</div>') +
      '</div>';

    el.querySelectorAll('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = graphState.nodeMap.get(btn.getAttribute('data-jump'));
        if (target) {
          graphState.selected = target;
          graphState.camX = -target.x;
          graphState.camY = -target.y;
          renderInspector(target);
          drawGraph();
        }
      });
    });
  }

  function renderCyclesList() {
    const el = document.getElementById('cycles-list');
    if (!el) return;
    if (!report.graph.cycles.length) {
      el.innerHTML = '<span class="text-xs text-emerald-400">✓ Zero circular dependencies detected.</span>';
      return;
    }
    el.innerHTML = report.graph.cycles.map((c, idx) =>
      '<button data-cycle-idx="' + idx + '" class="text-left w-full px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs transition cursor-pointer">' +
        '<span class="font-semibold text-rose-300 mr-2">' + (c.isTypeOnly ? '[type-only]' : '[runtime]') + '</span>' +
        '<span class="font-mono text-slate-200">' + esc(c.files.join(' → ')) + '</span>' +
      '</button>'
    ).join('');
    el.querySelectorAll('[data-cycle-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-cycle-idx'));
        const cycle = report.graph.cycles[idx];
        if (graphState.highlightedCycle && graphState.highlightedCycle === cycle.files) {
          graphState.highlightedCycle = null;
        } else {
          graphState.highlightedCycle = cycle.files;
        }
        drawGraph();
      });
    });
  }

  function findNodeAt(sx, sy) {
    const pt = screenToWorld(sx, sy);
    for (let i = graphState.nodes.length - 1; i >= 0; i--) {
      const n = graphState.nodes[i];
      if (graphState.cyclesOnly && !n.inCycle) continue;
      if (graphState.deadOnly && !n.isDead) continue;
      const dx = pt.x - n.x;
      const dy = pt.y - n.y;
      if (dx * dx + dy * dy <= (n.r + 5) * (n.r + 5)) return n;
    }
    return null;
  }

  function exportGraphSvg() {
    const { nodes, edges } = visibleGraph();
    if (!nodes.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - 60); maxX = Math.max(maxX, n.x + 60);
      minY = Math.min(minY, n.y - 40); maxY = Math.max(maxY, n.y + 40);
    }
    const vb = [minX, minY, Math.max(200, maxX - minX), Math.max(200, maxY - minY)].map((v) => v.toFixed(1)).join(' ');
    const lines = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb + '" style="background:#020617;font-family:monospace">',
      '<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"/></marker>',
      '<marker id="arrc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#ef4444"/></marker></defs>',
    ];
    for (const e of edges) {
      lines.push('<line x1="' + e.s.x.toFixed(1) + '" y1="' + e.s.y.toFixed(1) + '" x2="' + e.t.x.toFixed(1) + '" y2="' + e.t.y.toFixed(1) + '" stroke="' + (e.isCircular ? '#ef4444' : '#475569') + '" stroke-width="' + (e.isCircular ? 2 : 1) + '" marker-end="url(#' + (e.isCircular ? 'arrc' : 'arr') + ')"/>');
    }
    for (const n of nodes) {
      lines.push('<circle cx="' + n.x.toFixed(1) + '" cy="' + n.y.toFixed(1) + '" r="' + n.r.toFixed(1) + '" fill="' + nodeColor(n) + '"/>');
      lines.push('<text x="' + n.x.toFixed(1) + '" y="' + (n.y + n.r + 12).toFixed(1) + '" text-anchor="middle" font-size="10" fill="#e2e8f0">' + esc(n.label) + '</text>');
    }
    lines.push('</svg>');
    const blob = new Blob([lines.join('\n')], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (report.projectName || 'repoprobe') + '-graph.svg';
    a.click();
    URL.revokeObjectURL(url);
  }

  function wireGraphEvents() {
    if (!canvas) return;
    canvas.addEventListener('mousedown', (ev) => {
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const hit = findNodeAt(sx, sy);
      graphState.lastMouseX = sx;
      graphState.lastMouseY = sy;
      if (hit) {
        graphState.dragging = hit;
        graphState.selected = hit;
        renderInspector(hit);
        drawGraph();
      } else {
        graphState.panning = true;
      }
    });
    window.addEventListener('mousemove', (ev) => {
      if (activeTab !== 'graph') return;
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      if (graphState.dragging) {
        const pt = screenToWorld(sx, sy);
        graphState.dragging.x = pt.x;
        graphState.dragging.y = pt.y;
        drawGraph();
        return;
      }
      if (graphState.panning) {
        graphState.camX += (sx - graphState.lastMouseX) / graphState.zoom;
        graphState.camY += (sy - graphState.lastMouseY) / graphState.zoom;
        graphState.lastMouseX = sx;
        graphState.lastMouseY = sy;
        drawGraph();
        return;
      }
      const hit = findNodeAt(sx, sy);
      if (hit !== graphState.hovered) {
        graphState.hovered = hit;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
        drawGraph();
      }
    });
    window.addEventListener('mouseup', () => {
      graphState.dragging = null;
      graphState.panning = false;
    });
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.12 : 0.89;
      graphState.zoom = Math.max(0.18, Math.min(4, graphState.zoom * factor));
      drawGraph();
    }, { passive: false });
    window.addEventListener('resize', () => {
      if (activeTab === 'graph') {
        resizeCanvas();
        drawGraph();
      }
    });

    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(el.tagName === 'INPUT' && el.type === 'text' ? 'input' : 'change', fn); };
    bind('g-search', (e) => { graphState.search = e.target.value; drawGraph(); });
    bind('g-cycles', (e) => { graphState.cyclesOnly = e.target.checked; graphState.highlightedCycle = null; drawGraph(); });
    bind('g-dead', (e) => { graphState.deadOnly = e.target.checked; drawGraph(); });
    bind('g-labels', (e) => { graphState.showLabels = e.target.checked; drawGraph(); });
    bind('g-color', (e) => { graphState.colorBy = e.target.value; drawGraph(); });

    const btnReset = document.getElementById('g-reset');
    if (btnReset) btnReset.addEventListener('click', () => { graphState.highlightedCycle = null; fitGraph(); drawGraph(); });
    const btnSvg = document.getElementById('g-svg');
    if (btnSvg) btnSvg.addEventListener('click', exportGraphSvg);
    const btnPng = document.getElementById('g-png');
    if (btnPng) btnPng.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = (report.projectName || 'repoprobe') + '-graph.png';
      a.click();
    });
  }

  // Dead Code Tab
  function renderDeadCode() {
    const q = (document.getElementById('dc-search')?.value || '').toLowerCase();
    const minConf = Number(document.getElementById('dc-conf')?.value || 50);
    const confLabel = document.getElementById('dc-conf-val');
    if (confLabel) confLabel.textContent = minConf + '%';

    const files = report.deadCode.unusedFiles.filter((f) => f.confidence >= minConf && f.file.toLowerCase().includes(q));
    const exportsList = report.deadCode.unusedExports.filter((e) => e.confidence >= minConf && (e.file + ':' + e.name).toLowerCase().includes(q));
    const deps = report.deadCode.unusedDependencies.filter((d) => d.confidence >= minConf && d.name.toLowerCase().includes(q));

    const el = document.getElementById('deadcode-content');
    if (!el) return;
    el.innerHTML =
      '<div class="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">' +
        '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">' +
          '<h3 class="text-sm font-semibold mb-3">Unused Files (' + files.length + ')</h3>' +
          (files.length ? '<div class="space-y-2 max-h-72 overflow-auto rp-scrollbar">' + files.map((f) =>
            '<div class="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-3">' +
              '<div class="min-w-0"><div class="font-mono text-xs text-amber-300 truncate">' + esc(f.file) + '</div><div class="text-[11px] text-slate-400">' + esc(f.reason) + '</div></div>' +
              '<div class="shrink-0 text-right"><div class="text-xs font-semibold text-slate-200">' + f.confidence + '%</div><div class="text-[10px] text-slate-400">' + f.lines + 'L</div></div>' +
            '</div>'
          ).join('') + '</div>' : '<p class="text-xs text-emerald-400">✓ No unused files matching filters.</p>') +
        '</div>' +
        '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">' +
          '<h3 class="text-sm font-semibold mb-3">Unused Dependencies (' + deps.length + ')</h3>' +
          (deps.length ? '<div class="space-y-2 max-h-72 overflow-auto rp-scrollbar">' + deps.map((d) =>
            '<div class="p-2.5 rounded-lg bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-3">' +
              '<div class="min-w-0"><div class="font-mono text-xs text-amber-300">' + esc(d.name) + ' <span class="text-slate-500">' + esc(d.version) + '</span></div><div class="text-[11px] text-slate-400">' + esc(d.ecosystem + ' · ' + d.section + ' · ' + d.manifest) + '</div></div>' +
              '<div class="shrink-0 text-xs font-semibold text-slate-200">' + d.confidence + '%</div>' +
            '</div>'
          ).join('') + '</div>' : '<p class="text-xs text-emerald-400">✓ No unused dependencies matching filters.</p>') +
        '</div>' +
      '</div>' +
      '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">' +
        '<h3 class="text-sm font-semibold mb-3">Unused Exports (' + exportsList.length + ')</h3>' +
        (exportsList.length ? '<div class="overflow-x-auto"><table class="w-full text-xs text-left"><thead class="text-slate-400 border-b border-slate-800"><tr><th class="py-2 pr-3">Symbol</th><th class="py-2 pr-3">File</th><th class="py-2 pr-3">Kind</th><th class="py-2 pr-3">Confidence</th><th class="py-2">Note</th></tr></thead><tbody class="divide-y divide-slate-800/60">' +
          exportsList.slice(0, 120).map((e) =>
            '<tr><td class="py-2 pr-3 font-mono text-cyan-300 font-semibold">' + esc(e.name) + '</td>' +
            '<td class="py-2 pr-3 font-mono text-slate-300">' + esc(e.file + ':' + e.line) + '</td>' +
            '<td class="py-2 pr-3 text-slate-400">' + esc(e.kind) + '</td>' +
            '<td class="py-2 pr-3 font-semibold">' + e.confidence + '%</td>' +
            '<td class="py-2 text-slate-400">' + esc(e.usedInternally ? 'Used internally — drop export' : e.reason) + '</td></tr>'
          ).join('') + '</tbody></table></div>' : '<p class="text-xs text-emerald-400">✓ No unused exports matching filters.</p>') +
      '</div>';
  }
  const dcSearch = document.getElementById('dc-search');
  const dcConf = document.getElementById('dc-conf');
  if (dcSearch) dcSearch.addEventListener('input', renderDeadCode);
  if (dcConf) dcConf.addEventListener('input', renderDeadCode);
  renderDeadCode();

  // Hotspots & Bloat Tab
  const bloatEl = document.getElementById('bloat-content');
  if (bloatEl) {
    const spots = report.bloat.hotspots.slice(0, 20);
    const heavyHtml = report.bloat.heavyPackages.length
      ? report.bloat.heavyPackages.map((p) =>
          '<div class="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10">' +
            '<div class="flex items-center justify-between"><span class="font-mono text-sm font-semibold text-amber-300">' + esc(p.name) + '</span><span class="text-xs text-amber-200 font-semibold">~' + p.estimatedGzipKb + ' KB gzip</span></div>' +
            '<p class="text-xs text-slate-300 mt-1">' + esc(p.reason) + '</p>' +
            '<p class="text-xs text-emerald-300 mt-1">Swap: ' + esc(p.alternative) + '</p>' +
          '</div>'
        ).join('')
      : '<p class="text-xs text-emerald-400">✓ No known heavy dependencies detected.</p>';
    const dupHtml = report.bloat.duplicateGroups.length
      ? report.bloat.duplicateGroups.map((g) =>
          '<div class="p-3 rounded-xl border border-slate-800 bg-slate-950/60"><div class="text-xs font-semibold text-slate-200">' + esc(g.purpose) + ': <span class="text-amber-300 font-mono">' + esc(g.packages.join(', ')) + '</span></div><div class="text-xs text-slate-400 mt-1">' + esc(g.recommendation) + '</div></div>'
        ).join('')
      : '<p class="text-xs text-emerald-400">✓ No overlapping package groups detected.</p>';
    const assetHtml = report.bloat.largeAssets.length
      ? report.bloat.largeAssets.map((a) =>
          '<div class="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 flex justify-between text-xs"><span class="font-mono text-slate-200">' + esc(a.file) + '</span><span class="text-amber-300 font-semibold">' + fmtBytes(a.bytes) + '</span></div>'
        ).join('')
      : '<p class="text-xs text-emerald-400">✓ No oversized static assets found.</p>';

    bloatEl.innerHTML =
      '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 mb-5">' +
        '<h3 class="text-sm font-semibold mb-3">File Complexity & Size Hotspots</h3>' +
        '<div class="overflow-x-auto"><table class="w-full text-xs text-left"><thead class="text-slate-400 border-b border-slate-800"><tr><th class="py-2 pr-3">File</th><th class="py-2 pr-3">LOC</th><th class="py-2 pr-3">Size</th><th class="py-2 pr-3">CC</th><th class="py-2 pr-3">Nesting</th><th class="py-2 pr-3">In/Out</th><th class="py-2">Score</th></tr></thead><tbody class="divide-y divide-slate-800/60">' +
          spots.map((h) => {
            const col = h.hotspotScore >= 70 ? 'text-rose-400' : h.hotspotScore >= 45 ? 'text-amber-400' : 'text-emerald-400';
            return '<tr><td class="py-2 pr-3 font-mono text-slate-200">' + esc(h.file) + '</td><td class="py-2 pr-3">' + h.lines.code + '</td><td class="py-2 pr-3">' + fmtBytes(h.bytes) + '</td><td class="py-2 pr-3">' + h.cyclomaticComplexity + '</td><td class="py-2 pr-3">' + h.maxNestingDepth + '</td><td class="py-2 pr-3">' + h.fanIn + '/' + h.fanOut + '</td><td class="py-2 font-bold ' + col + '">' + h.hotspotScore + '</td></tr>';
          }).join('') +
        '</tbody></table></div>' +
      '</div>' +
      '<div class="grid grid-cols-1 lg:grid-cols-2 gap-5">' +
        '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"><h3 class="text-sm font-semibold mb-3">Heavy Package Alerts</h3><div class="space-y-3">' + heavyHtml + '</div></div>' +
        '<div class="space-y-5">' +
          '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"><h3 class="text-sm font-semibold mb-3">Overlapping Packages</h3><div class="space-y-2">' + dupHtml + '</div></div>' +
          '<div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"><h3 class="text-sm font-semibold mb-3">Large Static Assets</h3><div class="space-y-2">' + assetHtml + '</div></div>' +
        '</div>' +
      '</div>';
  }

  // Security Tab
  let secFilter = 'all';
  function renderSecurity() {
    const el = document.getElementById('security-content');
    if (!el) return;
    const items = report.security.findings.filter((f) => secFilter === 'all' || f.severity === secFilter);
    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    report.security.findings.forEach((f) => { if (counts[f.severity] !== undefined) counts[f.severity]++; });

    el.innerHTML =
      '<div class="flex flex-wrap items-center gap-2 mb-4">' +
        ['all', 'critical', 'high', 'medium', 'low'].map((k) => {
          const active = secFilter === k;
          const cnt = k === 'all' ? report.security.findings.length : counts[k];
          return '<button data-sev="' + k + '" class="px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition ' +
            (active ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300' : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200') +
            '">' + k.toUpperCase() + ' (' + cnt + ')</button>';
        }).join('') +
        '<span class="ml-auto text-xs text-slate-400">Lockfiles: ' + esc(report.security.lockfilesFound.join(', ') || 'none detected') + '</span>' +
      '</div>' +
      (items.length ? '<div class="space-y-3">' + items.map((f) =>
        '<div class="rounded-xl border border-slate-800 bg-slate-900/70 p-4">' +
          '<div class="flex flex-wrap items-center gap-2 mb-1">' +
            '<span class="px-2 py-0.5 text-[10px] font-bold uppercase rounded border ' + sevClass(f.severity) + '">' + esc(f.severity) + '</span>' +
            '<span class="text-sm font-semibold text-slate-100">' + esc(f.title) + '</span>' +
            (f.advisoryId ? '<span class="font-mono text-[11px] text-slate-400">' + esc(f.advisoryId) + '</span>' : '') +
          '</div>' +
          '<p class="text-xs text-slate-300">' + esc(f.message) + '</p>' +
          (f.fixHint ? '<p class="text-xs text-emerald-300 mt-1.5">Fix: ' + esc(f.fixHint) + '</p>' : '') +
        '</div>'
      ).join('') + '</div>' : '<div class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">✓ No findings matching this filter.</div>');

    el.querySelectorAll('[data-sev]').forEach((btn) => btn.addEventListener('click', () => {
      secFilter = btn.getAttribute('data-sev');
      renderSecurity();
    }));
  }
  renderSecurity();

  // AI Context Pack Tab
  let packFmt = 'md';
  const packPre = document.getElementById('pack-preview');
  const packMeta = document.getElementById('pack-meta');
  const btnPackMd = document.getElementById('pack-fmt-md');
  const btnPackXml = document.getElementById('pack-fmt-xml');
  const btnPackCopy = document.getElementById('pack-copy');
  const btnPackDl = document.getElementById('pack-dl');

  function updatePackView() {
    const p = packFmt === 'md' ? DATA.packMd : DATA.packXml;
    if (packPre) packPre.textContent = p.content;
    if (packMeta) packMeta.textContent = '~' + p.estimatedTokens.toLocaleString() + ' est. tokens · ' + p.filesIncluded + '/' + p.filesTotal + ' modules';
    if (btnPackMd) btnPackMd.className = 'px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ' + (packFmt === 'md' ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300' : 'border-slate-800 text-slate-400');
    if (btnPackXml) btnPackXml.className = 'px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ' + (packFmt === 'xml' ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300' : 'border-slate-800 text-slate-400');
  }
  if (btnPackMd) btnPackMd.addEventListener('click', () => { packFmt = 'md'; updatePackView(); });
  if (btnPackXml) btnPackXml.addEventListener('click', () => { packFmt = 'xml'; updatePackView(); });
  if (btnPackCopy) btnPackCopy.addEventListener('click', async () => {
    const p = packFmt === 'md' ? DATA.packMd : DATA.packXml;
    try {
      await navigator.clipboard.writeText(p.content);
      const old = btnPackCopy.textContent;
      btnPackCopy.textContent = 'Copied!';
      setTimeout(() => { btnPackCopy.textContent = old; }, 1400);
    } catch { /* fallback omitted */ }
  });
  if (btnPackDl) btnPackDl.addEventListener('click', () => {
    const p = packFmt === 'md' ? DATA.packMd : DATA.packXml;
    const blob = new Blob([p.content], { type: packFmt === 'md' ? 'text/markdown' : 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (report.projectName || 'repoprobe') + '-pack.' + packFmt;
    a.click();
    URL.revokeObjectURL(url);
  });
  updatePackView();
})();`;
