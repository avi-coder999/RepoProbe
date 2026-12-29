import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { scanRepository } from '../../core/scanner.js';
import { renderGraphOutput, type GraphExportFormat } from '../../reporters/graph.js';
import { renderHtmlReport } from '../../reporters/html.js';
import type { Logger } from '../../utils/logger.js';
import { getStringFlag, getStringListFlag, type ParsedCliArgs } from '../args.js';

const VALID_GRAPH_FORMATS = new Set<string>(['terminal', 'html', 'mermaid', 'dot', 'json']);

export async function runGraphCommand(args: ParsedCliArgs, logger: Logger): Promise<number> {
  const { flags } = args;
  const rawFormat =
    getStringFlag(flags, 'format') ?? (flags.html ? 'html' : flags.json ? 'json' : 'terminal');
  if (!VALID_GRAPH_FORMATS.has(rawFormat)) {
    logger.error(
      `Invalid graph format "${rawFormat}". Expected: terminal, html, mermaid, dot, json.`,
    );
    return 2;
  }

  const report = await scanRepository(args.target, {
    configPath: getStringFlag(flags, 'config'),
    cache: flags['no-cache'] ? false : undefined,
    cacheDir: getStringFlag(flags, 'cache-dir'),
    ignore: getStringListFlag(flags, 'ignore'),
  });

  const cyclesOnly = Boolean(flags['cycles-only']);
  let output: string;
  let defaultFile: string | null = null;

  if (rawFormat === 'html') {
    output = renderHtmlReport(report);
    defaultFile = 'repoprobe-graph.html';
  } else {
    output = renderGraphOutput(report, rawFormat as GraphExportFormat, cyclesOnly);
  }

  const outputFlag = getStringFlag(flags, 'output');
  const writeToFile = outputFlag ? outputFlag !== '-' : defaultFile !== null;

  if (writeToFile) {
    const outPath = resolve(outputFlag ?? (defaultFile as string));
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, output, 'utf8');
    logger.info(`Dependency graph (${rawFormat}) written to ${outPath}`);
  } else {
    process.stdout.write(output.endsWith('\n') ? output : `${output}\n`);
  }

  return 0;
}
