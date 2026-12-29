export interface Styler {
  enabled: boolean;
  bold(s: string): string;
  dim(s: string): string;
  red(s: string): string;
  green(s: string): string;
  yellow(s: string): string;
  cyan(s: string): string;
  indigo(s: string): string;
  bgRed(s: string): string;
}

function shouldUseColor(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout.isTTY);
}

/** Lightweight zero-dependency ANSI styler respecting NO_COLOR and FORCE_COLOR. */
export function createStyler(explicitColor?: boolean): Styler {
  const enabled = shouldUseColor(explicitColor);
  const wrap = (code: string, close: string) => (s: string) =>
    enabled ? `\u001b[${code}m${s}\u001b[${close}m` : s;

  return {
    enabled,
    bold: wrap('1', '22'),
    dim: wrap('2', '22'),
    red: wrap('31', '39'),
    green: wrap('32', '39'),
    yellow: wrap('33', '39'),
    cyan: wrap('36', '39'),
    indigo: wrap('38;5;105', '39'),
    bgRed: wrap('41;37;1', '0'),
  };
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\u001b\[[0-9;]*m/g, '');
}

/** Render a smooth horizontal score bar (0–100). */
export function bar(score: number, width: number, s: Styler): string {
  const clamped = Math.max(0, Math.min(100, score));
  const filled = Math.round((clamped / 100) * width);
  const empty = width - filled;
  const filledStr = '█'.repeat(filled);
  const emptyStr = '░'.repeat(empty);
  const colored =
    clamped >= 85 ? s.green(filledStr) : clamped >= 65 ? s.yellow(filledStr) : s.red(filledStr);
  return `${colored}${s.dim(emptyStr)}`;
}

/** Truncate long file paths cleanly from the left so filenames remain visible. */
export function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return `…${str.slice(str.length - (maxLen - 1))}`;
}

/** Format an aligned CLI table without external dependencies. */
export function renderTable(headers: string[], rows: string[][], s: Styler): string {
  const widths = headers.map((h) => h.length);
  for (const row of rows) {
    row.forEach((cell, i) => {
      const len = stripAnsi(cell).length;
      if (len > (widths[i] ?? 0)) widths[i] = len;
    });
  }

  const formatRow = (cells: string[], isHeader = false): string =>
    '  ' +
    cells
      .map((cell, i) => {
        const len = stripAnsi(cell).length;
        const pad = ' '.repeat(Math.max(0, (widths[i] ?? 0) - len));
        const rendered = isHeader ? s.dim(s.bold(cell)) : cell;
        return `${rendered}${pad}`;
      })
      .join('  ');

  const lines = [formatRow(headers, true)];
  const sepWidth = widths.reduce((sum, w) => sum + w, 0) + Math.max(0, widths.length - 1) * 2;
  lines.push(`  ${s.dim('─'.repeat(sepWidth))}`);
  for (const row of rows) {
    lines.push(formatRow(row));
  }
  return lines.join('\n');
}

/** Minimal TTY-only progress line renderer (writes to stderr so pipes stay clean). */
export function createProgressReporter(enabled: boolean): {
  update(message: string, ratio?: number): void;
  clear(): void;
} {
  const active = enabled && Boolean(process.stderr.isTTY);
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let idx = 0;

  return {
    update(message: string, ratio?: number) {
      if (!active) return;
      const spin = frames[idx % frames.length] ?? '•';
      idx += 1;
      const progress =
        ratio !== undefined
          ? ` [${'='.repeat(Math.round(ratio * 16))}${' '.repeat(Math.max(0, 16 - Math.round(ratio * 16)))}] ${Math.round(ratio * 100)}%`
          : '';
      process.stderr.write(`\r\u001b[K${spin} ${message}${progress}`);
    },
    clear() {
      if (!active) return;
      process.stderr.write('\r\u001b[K');
    },
  };
}
