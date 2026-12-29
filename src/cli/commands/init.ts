import { access, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createStarterConfig } from '../../utils/config.js';
import type { Logger } from '../../utils/logger.js';
import type { ParsedCliArgs } from '../args.js';

const STARTER_WORKFLOW = `name: RepoProbe Health Gate

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read
  security-events: write

jobs:
  health-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - name: Run RepoProbe scan (SARIF + CI gate)
        run: npx --yes repoprobe scan . --ci --min-score 70 --max-cycles 0 --format sarif --output repoprobe.sarif
      - name: Upload SARIF report
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: repoprobe.sarif
`;

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export async function runInitCommand(args: ParsedCliArgs, logger: Logger): Promise<number> {
  const rootDir = resolve(args.target);
  const configPath = join(rootDir, 'repoprobe.config.json');
  const force = Boolean(args.flags.force);
  const dryRun = Boolean(args.flags['dry-run']);

  if (!dryRun && (await fileExists(configPath)) && !force) {
    logger.error(
      `repoprobe.config.json already exists at ${configPath}. Use --force to overwrite.`,
    );
    return 2;
  }

  if (dryRun) {
    logger.info(`[dry-run] Would write ${configPath}`);
  } else {
    await mkdir(rootDir, { recursive: true });
    await writeFile(configPath, `${JSON.stringify(createStarterConfig(), null, 2)}\n`, 'utf8');
    logger.info(`Created ${configPath}`);
  }

  if (args.flags['github-action']) {
    const wfDir = join(rootDir, '.github', 'workflows');
    const wfPath = join(wfDir, 'repoprobe.yml');
    if (dryRun) {
      logger.info(`[dry-run] Would write ${wfPath}`);
    } else if ((await fileExists(wfPath)) && !force) {
      logger.warn(`${wfPath} already exists — skipping (use --force to overwrite).`);
    } else {
      await mkdir(wfDir, { recursive: true });
      await writeFile(wfPath, STARTER_WORKFLOW, 'utf8');
      logger.info(`Created ${wfPath}`);
    }
  }

  return 0;
}
