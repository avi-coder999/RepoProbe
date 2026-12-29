import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface ThresholdConfig {
  minScore: number;
  maxCycles: number;
  maxUnusedFiles: number | null;
  maxUnusedExports: number | null;
  maxFileLines: number;
  maxFileBytes: number;
  maxComplexity: number;
  maxFunctionLines: number;
  minDeadCodeConfidence: number;
  failOn: Severity | 'none';
}

export interface RepoProbeConfig {
  ignore: string[];
  entrypoints: string[];
  cache: boolean;
  cacheDir: string;
  thresholds: ThresholdConfig;
  rules: Record<string, boolean | Severity>;
  pack: {
    format: 'md' | 'xml';
    maxTokens: number;
    includeTree: boolean;
    includeGraph: boolean;
    includeSignatures: boolean;
  };
}

export const DEFAULT_CONFIG: RepoProbeConfig = {
  ignore: [],
  entrypoints: [],
  cache: true,
  cacheDir: '.repoprobe-cache',
  thresholds: {
    minScore: 0,
    maxCycles: Number.POSITIVE_INFINITY,
    maxUnusedFiles: null,
    maxUnusedExports: null,
    maxFileLines: 500,
    maxFileBytes: 25 * 1024,
    maxComplexity: 20,
    maxFunctionLines: 80,
    minDeadCodeConfidence: 50,
    failOn: 'none',
  },
  rules: {},
  pack: {
    format: 'md',
    maxTokens: 16000,
    includeTree: true,
    includeGraph: true,
    includeSignatures: true,
  },
};

const VALID_SEVERITIES = new Set<string>(['critical', 'high', 'medium', 'low', 'info', 'none']);
const CONFIG_FILES = ['repoprobe.config.json', '.repoproberc.json', '.repoproberc'];

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ConfigError(`Config field "${field}" must be an array of strings.`);
  }
  return value;
}

function assertNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new ConfigError(`Config field "${field}" must be a non-negative number.`);
  }
  return value;
}

function mergeConfig(raw: Record<string, unknown>): RepoProbeConfig {
  const config: RepoProbeConfig = {
    ignore: [...DEFAULT_CONFIG.ignore],
    entrypoints: [...DEFAULT_CONFIG.entrypoints],
    cache: DEFAULT_CONFIG.cache,
    cacheDir: DEFAULT_CONFIG.cacheDir,
    thresholds: { ...DEFAULT_CONFIG.thresholds },
    rules: { ...DEFAULT_CONFIG.rules },
    pack: { ...DEFAULT_CONFIG.pack },
  };

  if (raw.ignore !== undefined) {
    config.ignore = assertStringArray(raw.ignore, 'ignore');
  }
  if (raw.entrypoints !== undefined) {
    config.entrypoints = assertStringArray(raw.entrypoints, 'entrypoints');
  }
  if (raw.cache !== undefined) {
    if (typeof raw.cache !== 'boolean') {
      throw new ConfigError('Config field "cache" must be a boolean.');
    }
    config.cache = raw.cache;
  }
  if (raw.cacheDir !== undefined) {
    if (typeof raw.cacheDir !== 'string' || raw.cacheDir.trim() === '') {
      throw new ConfigError('Config field "cacheDir" must be a non-empty string.');
    }
    config.cacheDir = raw.cacheDir;
  }

  if (raw.thresholds !== undefined) {
    if (!isPlainObject(raw.thresholds)) {
      throw new ConfigError('Config field "thresholds" must be an object.');
    }
    const t = raw.thresholds;
    if (t.minScore !== undefined) {
      const score = assertNumber(t.minScore, 'thresholds.minScore');
      if (score > 100) {
        throw new ConfigError('Config field "thresholds.minScore" must be between 0 and 100.');
      }
      config.thresholds.minScore = score;
    }
    if (t.maxCycles !== undefined) {
      config.thresholds.maxCycles = assertNumber(t.maxCycles, 'thresholds.maxCycles');
    }
    if (t.maxUnusedFiles !== undefined && t.maxUnusedFiles !== null) {
      config.thresholds.maxUnusedFiles = assertNumber(
        t.maxUnusedFiles,
        'thresholds.maxUnusedFiles',
      );
    }
    if (t.maxUnusedExports !== undefined && t.maxUnusedExports !== null) {
      config.thresholds.maxUnusedExports = assertNumber(
        t.maxUnusedExports,
        'thresholds.maxUnusedExports',
      );
    }
    if (t.maxFileLines !== undefined) {
      config.thresholds.maxFileLines = assertNumber(t.maxFileLines, 'thresholds.maxFileLines');
    }
    if (t.maxFileBytes !== undefined) {
      config.thresholds.maxFileBytes = assertNumber(t.maxFileBytes, 'thresholds.maxFileBytes');
    }
    if (t.maxComplexity !== undefined) {
      config.thresholds.maxComplexity = assertNumber(t.maxComplexity, 'thresholds.maxComplexity');
    }
    if (t.maxFunctionLines !== undefined) {
      config.thresholds.maxFunctionLines = assertNumber(
        t.maxFunctionLines,
        'thresholds.maxFunctionLines',
      );
    }
    if (t.minDeadCodeConfidence !== undefined) {
      const conf = assertNumber(t.minDeadCodeConfidence, 'thresholds.minDeadCodeConfidence');
      if (conf > 100) {
        throw new ConfigError(
          'Config field "thresholds.minDeadCodeConfidence" must be between 0 and 100.',
        );
      }
      config.thresholds.minDeadCodeConfidence = conf;
    }
    if (t.failOn !== undefined) {
      if (typeof t.failOn !== 'string' || !VALID_SEVERITIES.has(t.failOn)) {
        throw new ConfigError(
          'Config field "thresholds.failOn" must be one of: critical, high, medium, low, info, none.',
        );
      }
      config.thresholds.failOn = t.failOn as Severity | 'none';
    }
  }

  if (raw.rules !== undefined) {
    if (!isPlainObject(raw.rules)) {
      throw new ConfigError('Config field "rules" must be an object.');
    }
    for (const [ruleId, value] of Object.entries(raw.rules)) {
      if (typeof value === 'boolean') {
        config.rules[ruleId] = value;
      } else if (typeof value === 'string' && VALID_SEVERITIES.has(value) && value !== 'none') {
        config.rules[ruleId] = value as Severity;
      } else {
        throw new ConfigError(
          `Config field "rules.${ruleId}" must be a boolean or severity (critical|high|medium|low|info).`,
        );
      }
    }
  }

  if (raw.pack !== undefined) {
    if (!isPlainObject(raw.pack)) {
      throw new ConfigError('Config field "pack" must be an object.');
    }
    const p = raw.pack;
    if (p.format !== undefined) {
      if (p.format !== 'md' && p.format !== 'xml') {
        throw new ConfigError('Config field "pack.format" must be "md" or "xml".');
      }
      config.pack.format = p.format;
    }
    if (p.maxTokens !== undefined) {
      config.pack.maxTokens = Math.max(500, assertNumber(p.maxTokens, 'pack.maxTokens'));
    }
    if (p.includeTree !== undefined) {
      if (typeof p.includeTree !== 'boolean') {
        throw new ConfigError('Config field "pack.includeTree" must be a boolean.');
      }
      config.pack.includeTree = p.includeTree;
    }
    if (p.includeGraph !== undefined) {
      if (typeof p.includeGraph !== 'boolean') {
        throw new ConfigError('Config field "pack.includeGraph" must be a boolean.');
      }
      config.pack.includeGraph = p.includeGraph;
    }
    if (p.includeSignatures !== undefined) {
      if (typeof p.includeSignatures !== 'boolean') {
        throw new ConfigError('Config field "pack.includeSignatures" must be a boolean.');
      }
      config.pack.includeSignatures = p.includeSignatures;
    }
  }

  return config;
}

export interface LoadedConfig {
  config: RepoProbeConfig;
  source: string | null;
}

/** Load optional RepoProbe config from rootDir, returning defaults when absent. */
export async function loadConfig(rootDir: string, explicitPath?: string): Promise<LoadedConfig> {
  if (explicitPath) {
    let rawText: string;
    try {
      rawText = await readFile(explicitPath, 'utf8');
    } catch {
      throw new ConfigError(`Unable to read config file: ${explicitPath}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new ConfigError(`Invalid JSON in config file: ${explicitPath}`);
    }
    if (!isPlainObject(parsed)) {
      throw new ConfigError(`Config file must contain a JSON object: ${explicitPath}`);
    }
    return { config: mergeConfig(parsed), source: explicitPath };
  }

  for (const filename of CONFIG_FILES) {
    const candidate = join(rootDir, filename);
    try {
      const rawText = await readFile(candidate, 'utf8');
      const parsed: unknown = JSON.parse(rawText);
      if (!isPlainObject(parsed)) {
        throw new ConfigError(`Config file must contain a JSON object: ${candidate}`);
      }
      return { config: mergeConfig(parsed), source: filename };
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new ConfigError(`Failed to parse config file ${filename}: ${(err as Error).message}`);
      }
    }
  }

  // Fallback: check package.json "repoprobe" field
  try {
    const pkgRaw = await readFile(join(rootDir, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { repoprobe?: unknown };
    if (pkg.repoprobe !== undefined) {
      if (!isPlainObject(pkg.repoprobe)) {
        throw new ConfigError('package.json "repoprobe" field must be an object.');
      }
      return { config: mergeConfig(pkg.repoprobe), source: 'package.json#repoprobe' };
    }
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    // Ignore missing or unreadable package.json
  }

  return { config: mergeConfig({}), source: null };
}

/** Generate a clean starter repoprobe.config.json object. */
export function createStarterConfig(): Record<string, unknown> {
  return {
    ignore: ['**/*.generated.*', 'fixtures/**'],
    entrypoints: [],
    cache: true,
    thresholds: {
      minScore: 70,
      maxCycles: 0,
      maxFileLines: 500,
      maxFileBytes: 25600,
      maxComplexity: 20,
      minDeadCodeConfidence: 60,
      failOn: 'critical',
    },
    rules: {
      RP001: 'high',
      RP003: 'low',
    },
    pack: {
      format: 'md',
      maxTokens: 16000,
      includeTree: true,
      includeGraph: true,
      includeSignatures: true,
    },
  };
}
