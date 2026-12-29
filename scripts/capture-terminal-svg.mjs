import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const cliPath = join(rootDir, 'dist', 'cli.js');
const outputSvg = join(rootDir, 'docs', 'assets', 'terminal-demo.svg');
const outputTxt = join(rootDir, 'docs', 'assets', 'terminal-demo.txt');

const ANSI_COLORS = {
  31: '#f87171',
  32: '#34d399',
  33: '#fbbf24',
  36: '#22d3ee',
  '38;5;105': '#818cf8',
};

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\u001b\[[0-9;]*m/g, '');
}

/** Parse ANSI SGR sequences into styled SVG <tspan> fragments. */
function renderAnsiLineToTspans(line) {
  // eslint-disable-next-line no-control-regex
  const parts = line.split(/(\u001b\[[0-9;]*m)/);
  let fg = '#e2e8f0';
  let bg = null;
  let bold = false;
  let dim = false;
  let out = '';

  for (const part of parts) {
    if (!part) continue;
    // eslint-disable-next-line no-control-regex
    const m = /^\u001b\[([0-9;]*)m$/.exec(part);
    if (m) {
      const code = m[1];
      if (code === '0') {
        fg = '#e2e8f0';
        bg = null;
        bold = false;
        dim = false;
      } else if (code === '1') {
        bold = true;
      } else if (code === '22') {
        bold = false;
        dim = false;
      } else if (code === '2') {
        dim = true;
      } else if (code === '39') {
        fg = '#e2e8f0';
      } else if (code === '41;37;1') {
        bg = '#ef4444';
        fg = '#fef2f2';
        bold = true;
      } else if (ANSI_COLORS[code]) {
        fg = ANSI_COLORS[code];
      }
      continue;
    }

    const attrs = [`fill="${fg}"`];
    if (bold) attrs.push('font-weight="700"');
    if (dim) attrs.push('opacity="0.65"');
    if (bg) {
      attrs.push('font-weight="700"');
      attrs[0] = 'fill="#fca5a5"';
    }
    out += `<tspan ${attrs.join(' ')}>${escapeXml(part)}</tspan>`;
  }

  return out || ' ';
}

const raw = execFileSync(
  process.execPath,
  [cliPath, 'scan', 'examples/sample-ts-app', '--no-cache'],
  {
    cwd: rootDir,
    env: { ...process.env, FORCE_COLOR: '1' },
    encoding: 'utf8',
  },
);

const cleanRaw = `$ npx repoprobe scan examples/sample-ts-app --no-cache\n${stripAnsi(raw).trimEnd()}\n`;
mkdirSync(dirname(outputSvg), { recursive: true });
writeFileSync(outputTxt, cleanRaw, 'utf8');

const ansiLines = [
  '\u001b[36m$\u001b[39m \u001b[1mnode dist/cli.js scan examples/sample-ts-app --no-cache\u001b[22m',
  ...raw.trimEnd().split(/\r?\n/),
];

const fontSize = 13;
const lineHeight = 19;
const padX = 24;
const headerH = 44;
const padBottom = 22;
const maxChars = Math.max(...ansiLines.map((l) => stripAnsi(l).length), 88);
const width = Math.max(920, Math.ceil(maxChars * 7.85 + padX * 2));
const height = headerH + ansiLines.length * lineHeight + padBottom;

const bodySvg = ansiLines
  .map((line, i) => {
    const y = headerH + 20 + i * lineHeight;
    return `  <text x="${padX}" y="${y}" xml:space="preserve">${renderAnsiLineToTspans(line)}</text>`;
  })
  .join('\n');

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="RepoProbe real terminal scan output on examples/sample-ts-app">
  <rect width="${width}" height="${height}" rx="12" fill="#0f172a"/>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="11.5" fill="none" stroke="#334155"/>
  <path d="M 0 12 Q 0 0 12 0 L ${width - 12} 0 Q ${width} 0 ${width} 12 L ${width} 38 L 0 38 Z" fill="#1e293b"/>
  <circle cx="22" cy="19" r="6" fill="#ef4444"/>
  <circle cx="42" cy="19" r="6" fill="#f59e0b"/>
  <circle cx="62" cy="19" r="6" fill="#10b981"/>
  <text x="${width / 2}" y="23" text-anchor="middle" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12">repoprobe — sample-ts-app (live CLI capture)</text>
  <g font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="${fontSize}">
${bodySvg}
  </g>
</svg>
`;

writeFileSync(outputSvg, svg, 'utf8');
console.log(
  `Captured terminal SVG: ${outputSvg} (${(svg.length / 1024).toFixed(1)} KB, ${ansiLines.length} lines)`,
);
