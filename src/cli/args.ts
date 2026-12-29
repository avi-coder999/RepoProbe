export type CommandName = 'scan' | 'graph' | 'pack' | 'init' | 'help' | 'version';

export interface ParsedCliArgs {
  command: CommandName;
  target: string;
  flags: Record<string, string | boolean | string[]>;
  errors: string[];
}

const KNOWN_COMMANDS = new Set<string>(['scan', 'graph', 'pack', 'init', 'help']);

const SHORT_FLAGS: Record<string, string> = {
  f: 'format',
  o: 'output',
  c: 'config',
  h: 'help',
  v: 'version',
  q: 'quiet',
  V: 'verbose',
};

const BOOLEAN_FLAGS = new Set<string>([
  'help',
  'version',
  'pack',
  'html',
  'json',
  'sarif',
  'ci',
  'online',
  'open',
  'no-cache',
  'no-color',
  'minify',
  'verbose',
  'quiet',
  'cycles-only',
  'include-tests',
  'no-tree',
  'no-graph',
  'no-signatures',
  'force',
  'dry-run',
  'github-action',
]);

const VALUE_FLAGS = new Set<string>([
  'format',
  'output',
  'config',
  'cache-dir',
  'min-score',
  'max-cycles',
  'max-unused-files',
  'max-unused-exports',
  'fail-on',
  'max-tokens',
  'ignore',
  'focus',
]);

const REPEATABLE_FLAGS = new Set<string>(['ignore', 'focus']);

/** Ultra-fast zero-dependency CLI argument parser supporting subcommands and shorthand root flags. */
export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  const positionals: string[] = [];
  const errors: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';

    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      const name = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
      const inlineVal = eqIdx === -1 ? undefined : token.slice(eqIdx + 1);

      if (BOOLEAN_FLAGS.has(name)) {
        flags[name] = true;
      } else if (VALUE_FLAGS.has(name)) {
        let val = inlineVal;
        if (val === undefined) {
          const next = argv[i + 1];
          if (next === undefined || (next.startsWith('-') && next !== '-')) {
            errors.push(`Flag --${name} requires a value.`);
            continue;
          }
          val = next;
          i += 1;
        }
        if (REPEATABLE_FLAGS.has(name)) {
          const prev = Array.isArray(flags[name]) ? (flags[name] as string[]) : [];
          prev.push(val);
          flags[name] = prev;
        } else {
          flags[name] = val;
        }
      } else {
        errors.push(`Unknown flag: --${name}`);
      }
      continue;
    }

    if (token.startsWith('-') && token.length > 1) {
      const shortKey = token[1] ?? '';
      const mapped = SHORT_FLAGS[shortKey];
      if (!mapped) {
        errors.push(`Unknown short flag: -${shortKey}`);
        continue;
      }
      if (BOOLEAN_FLAGS.has(mapped)) {
        flags[mapped] = true;
      } else if (VALUE_FLAGS.has(mapped)) {
        const rest = token.length > 2 ? token.slice(2) : argv[i + 1];
        if (rest === undefined) {
          errors.push(`Flag -${shortKey} (--${mapped}) requires a value.`);
          continue;
        }
        if (token.length === 2) i += 1;
        flags[mapped] = rest;
      }
      continue;
    }

    positionals.push(token);
  }

  if (flags.help) {
    return { command: 'help', target: '.', flags, errors };
  }
  if (flags.version) {
    return { command: 'version', target: '.', flags, errors };
  }

  let command: CommandName = 'scan';
  let target: string;

  const first = positionals[0];
  if (first && KNOWN_COMMANDS.has(first)) {
    command = first as CommandName;
    target = positionals[1] ?? '.';
  } else {
    if (flags.pack) {
      command = 'pack';
    }
    target = first ?? '.';
  }

  return { command, target, flags, errors };
}

export function getStringFlag(flags: ParsedCliArgs['flags'], key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

export function getStringListFlag(flags: ParsedCliArgs['flags'], key: string): string[] {
  const val = flags[key];
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') return [val];
  return [];
}

export function getNumberFlag(
  flags: ParsedCliArgs['flags'],
  key: string,
): { value?: number; error?: string } {
  const raw = getStringFlag(flags, key);
  if (raw === undefined) return {};
  const n = Number(raw);
  if (Number.isNaN(n) || n < 0) {
    return { error: `Flag --${key} must be a non-negative number (received "${raw}").` };
  }
  return { value: n };
}

export function getHelpText(version: string): string {
  return `RepoProbe v${version} — Ultra-fast, zero-config codebase health scanner

Usage:
  repoprobe [path] [options]          Scan codebase & print health report (default)
  repoprobe scan [path] [options]     Run full health scan & CI gate
  repoprobe graph [path] [options]    Export dependency graph (html, mermaid, dot, json, terminal)
  repoprobe pack [path] [options]     Generate AI-ready context pack (md, xml)
  repoprobe init [path] [options]     Create starter repoprobe.config.json

Quick Shorthands:
  repoprobe .                         Instant terminal health report
  repoprobe --html                    Generate self-contained repoprobe-report.html
  repoprobe --pack                    Output token-optimized Markdown AI context pack

Scan Options:
  -f, --format <fmt>                  terminal | html | json | sarif (default: terminal)
  -o, --output <file>                 Write output to file (use "-" for stdout)
      --html / --json / --sarif       Shorthand format selectors
      --ci                            CI mode (non-interactive, quiet progress)
      --min-score <0-100>             Fail with exit code 1 if score is below threshold
      --max-cycles <n>                Fail with exit code 1 if runtime cycles exceed n
      --max-unused-files <n>          Fail if unused files exceed n
      --max-unused-exports <n>        Fail if unused exports exceed n
      --fail-on <severity>            critical | high | medium | low | none
      --ignore <glob>                 Extra ignore glob (repeatable)
      --online                        Opt in to OSV.dev online dependency CVE lookup
      --no-cache                      Disable incremental AST cache
      --cache-dir <dir>               Custom cache directory (default: .repoprobe-cache)
  -c, --config <path>                 Explicit config file path
      --open                          Open generated HTML dashboard in default browser
      --minify                        Minify JSON output
      --no-color                      Disable ANSI colors
  -V, --verbose                       Show all findings and debug details
  -q, --quiet                         Suppress non-error stderr messages

Graph Options:
  -f, --format <fmt>                  terminal | html | mermaid | dot | json (default: terminal)
      --cycles-only                   Include only nodes/edges inside circular dependencies

Pack Options:
  -f, --format <fmt>                  md | xml (default: md)
      --max-tokens <n>                Token budget target (default: 16000)
      --focus <glob>                  Prioritize matching files (repeatable)
      --include-tests                 Include test files in the context pack
      --no-tree                       Omit directory tree
      --no-graph                      Omit dependency hub/cycle summary
      --no-signatures                 Omit module export signatures

Init Options:
      --force                         Overwrite existing repoprobe.config.json
      --dry-run                       Preview files to be created without writing
      --github-action                 Also scaffold .github/workflows/repoprobe.yml

Global:
  -h, --help                          Show this help message
  -v, --version                       Print version number

Exit Codes:
  0  Scan passed all configured health gates
  1  CI health gate failed
  2  Invalid CLI usage, config error, or runtime error
`;
}
