import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { scanRepository } from '../../core/scanner.js';
import { renderHtmlReport } from '../../reporters/html.js';
import { renderJsonReport } from '../../reporters/json.js';
import { renderSarifReport } from '../../reporters/sarif.js';
import { renderTerminalReport } from '../../reporters/terminal.js';
import type { Severity, ThresholdConfig } from '../../utils/config.js';
import type { Logger } from '../../utils/logger.js';
import { getNumberFlag, getStringFlag, getStringListFlag, type ParsedCliArgs } from '../args.js';
import { createProgressReporter } from '../ui.js';

export type ScanOutputFormat = 'terminal' | 'html' | 'json' | 'sarif';

const VALID_FORMATS = new Set<string>(['terminal', 'html', 'json', 'sarif']);
const VALID_FAIL_ON = new Set<string>(['critical', 'high', 'medium', 'low', 'info', 'none']);

/** Open a local HTML report in the system default browser safely without a shell. */
function openInBrowser(filePath: string): void {
  if (process.platform === 'darwin') {
    execFile('open', [filePath], () => {});
  } else if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', filePath], { windowsHide: true }, () => {});
  } else {
    execFile('xdg-open', [filePath], () => {});
  }
}

export async function runScanCommand(args: ParsedCliArgs, logger: Logger): Promise<number> {
  const { flags } = args;

  let format: ScanOutputFormat = 'terminal';
  const explicitFmt = getStringFlag(flags, 'format');
  if (explicitFmt) {
    if (!VALID_FORMATS.has(explicitFmt)) {
      logger.error(`Invalid scan format "${explicitFmt}". Expected: terminal, html, json, sarif.`);
      return 2;
    }
    format = explicitFmt as ScanOutputFormat;
  } else if (flags.html) {
    format = 'html';
  } else if (flags.json) {
    format = 'json';
  } else if (flags.sarif) {
    format = 'sarif';
  }

  const thresholds: Partial<ThresholdConfig> = {};
  const minScore = getNumberFlag(flags, 'min-score');
  if (minScore.error) {
    logger.error(minScore.error);
    return 2;
  }
  if (minScore.value !== undefined) {
    if (minScore.value > 100) {
      logger.error('Flag --min-score must be between 0 and 100.');
      return 2;
    }
    thresholds.minScore = minScore.value;
  }

  const maxCycles = getNumberFlag(flags, 'max-cycles');
  if (maxCycles.error) {
    logger.error(maxCycles.error);
    return 2;
  }
  if (maxCycles.value !== undefined) thresholds.maxCycles = maxCycles.value;

  const maxUnusedFiles = getNumberFlag(flags, 'max-unused-files');
  if (maxUnusedFiles.error) {
    logger.error(maxUnusedFiles.error);
    return 2;
  }
  if (maxUnusedFiles.value !== undefined) thresholds.maxUnusedFiles = maxUnusedFiles.value;

  const maxUnusedExports = getNumberFlag(flags, 'max-unused-exports');
  if (maxUnusedExports.error) {
    logger.error(maxUnusedExports.error);
    return 2;
  }
  if (maxUnusedExports.value !== undefined) thresholds.maxUnusedExports = maxUnusedExports.value;

  const failOn = getStringFlag(flags, 'fail-on');
  if (failOn !== undefined) {
    if (!VALID_FAIL_ON.has(failOn)) {
      logger.error(
        `Invalid --fail-on severity "${failOn}". Expected: critical, high, medium, low, info, none.`,
      );
      return 2;
    }
    thresholds.failOn = failOn as Severity | 'none';
  }

  const isCi = Boolean(flags.ci);
  const progress = createProgressReporter(!isCi && !flags.quiet && format === 'terminal');

  const report = await scanRepository(args.target, {
    configPath: getStringFlag(flags, 'config'),
    cache: flags['no-cache'] ? false : undefined,
    cacheDir: getStringFlag(flags, 'cache-dir'),
    ignore: getStringListFlag(flags, 'ignore'),
    thresholds,
    online: Boolean(flags.online),
    onProgress: (ev) => {
      if (ev.phase === 'parse' && ev.total && ev.total > 0) {
        progress.update(ev.message, (ev.completed ?? 0) / ev.total);
      } else if (ev.phase === 'done') {
        progress.clear();
      } else {
        progress.update(ev.message);
      }
    },
  });
  progress.clear();

  let rendered: string;
  let defaultOutput: string | null = null;
  if (format === 'html') {
    rendered = renderHtmlReport(report);
    defaultOutput = 'repoprobe-report.html';
  } else if (format === 'json') {
    rendered = renderJsonReport(report, { minify: Boolean(flags.minify) });
  } else if (format === 'sarif') {
    rendered = renderSarifReport(report);
  } else {
    rendered = renderTerminalReport(report, {
      verbose: Boolean(flags.verbose),
      color: flags['no-color'] ? false : undefined,
    });
  }

  const outputFlag = getStringFlag(flags, 'output');
  const writeToFile = outputFlag ? outputFlag !== '-' : defaultOutput !== null;

  if (writeToFile) {
    const outPath = resolve(outputFlag ?? (defaultOutput as string));
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, rendered, 'utf8');
    logger.info(
      `RepoProbe ${format.toUpperCase()} report written to ${outPath} (Score: ${report.score.overall}/100 ${report.score.grade})`,
    );
    if (flags.open && format === 'html') {
      openInBrowser(outPath);
    }
  } else {
    process.stdout.write(rendered.endsWith('\n') ? rendered : `${rendered}\n`);
  }

  return report.gate.passed ? 0 : 1;
}
