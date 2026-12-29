import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { scanRepository } from '../../core/scanner.js';
import { generateContextPack } from '../../reporters/pack.js';
import { loadConfig } from '../../utils/config.js';
import type { Logger } from '../../utils/logger.js';
import { getNumberFlag, getStringFlag, getStringListFlag, type ParsedCliArgs } from '../args.js';

export async function runPackCommand(args: ParsedCliArgs, logger: Logger): Promise<number> {
  const { flags } = args;
  const rootDir = resolve(args.target);
  const { config } = await loadConfig(rootDir, getStringFlag(flags, 'config'));

  const rawFmt = getStringFlag(flags, 'format') ?? config.pack.format;
  if (rawFmt !== 'md' && rawFmt !== 'xml') {
    logger.error(`Invalid pack format "${rawFmt}". Expected: md, xml.`);
    return 2;
  }

  const maxTokensFlag = getNumberFlag(flags, 'max-tokens');
  if (maxTokensFlag.error) {
    logger.error(maxTokensFlag.error);
    return 2;
  }
  const maxTokens = maxTokensFlag.value ?? config.pack.maxTokens;

  const report = await scanRepository(args.target, {
    configPath: getStringFlag(flags, 'config'),
    cache: flags['no-cache'] ? false : undefined,
    cacheDir: getStringFlag(flags, 'cache-dir'),
    ignore: getStringListFlag(flags, 'ignore'),
  });

  const result = generateContextPack(report, {
    format: rawFmt,
    maxTokens,
    includeTree: flags['no-tree'] ? false : config.pack.includeTree,
    includeGraph: flags['no-graph'] ? false : config.pack.includeGraph,
    includeSignatures: flags['no-signatures'] ? false : config.pack.includeSignatures,
    includeTests: Boolean(flags['include-tests']),
    focusGlobs: getStringListFlag(flags, 'focus'),
  });

  const outputFlag = getStringFlag(flags, 'output');
  if (outputFlag && outputFlag !== '-') {
    const outPath = resolve(outputFlag);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, result.content, 'utf8');
    logger.info(
      `AI context pack (${result.format}) written to ${outPath} (~${result.estimatedTokens.toLocaleString()} est. tokens, ${result.filesIncluded}/${result.filesTotal} modules)`,
    );
  } else {
    process.stdout.write(result.content.endsWith('\n') ? result.content : `${result.content}\n`);
  }

  return 0;
}
