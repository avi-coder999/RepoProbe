import { ConfigError } from '../utils/config.js';
import { createLogger } from '../utils/logger.js';
import { getVersion } from '../utils/version.js';
import { getHelpText, parseCliArgs } from './args.js';
import { runGraphCommand } from './commands/graph.js';
import { runInitCommand } from './commands/init.js';
import { runPackCommand } from './commands/pack.js';
import { runScanCommand } from './commands/scan.js';

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const args = parseCliArgs(argv);
  const logLevel = args.flags.quiet ? 'quiet' : args.flags.verbose ? 'verbose' : 'normal';
  const logger = createLogger(logLevel);

  if (args.errors.length > 0) {
    for (const err of args.errors) {
      logger.error(err);
    }
    logger.info('Run `repoprobe --help` for usage instructions.');
    return 2;
  }

  try {
    switch (args.command) {
      case 'help':
        process.stdout.write(getHelpText(getVersion()));
        return 0;
      case 'version':
        process.stdout.write(`${getVersion()}\n`);
        return 0;
      case 'scan':
        return await runScanCommand(args, logger);
      case 'graph':
        return await runGraphCommand(args, logger);
      case 'pack':
        return await runPackCommand(args, logger);
      case 'init':
        return await runInitCommand(args, logger);
      default:
        logger.error(`Unknown command: ${String(args.command)}`);
        return 2;
    }
  } catch (err) {
    if (err instanceof ConfigError) {
      logger.error(`Configuration error: ${err.message}`);
    } else if (err instanceof Error) {
      logger.error(err.message);
      if (args.flags.verbose && err.stack) {
        logger.debug(err.stack);
      }
    } else {
      logger.error(String(err));
    }
    return 2;
  }
}

void main().then((code) => {
  process.exitCode = code;
});
