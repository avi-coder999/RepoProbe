import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ParsedFile } from '../core/analyzers/types.js';
import { getVersion } from './version.js';

export const CACHE_SCHEMA_VERSION = 1;

export interface CacheEntry {
  size: number;
  mtimeMs: number;
  hash: string;
  parsed: ParsedFile;
}

interface CachePayload {
  schemaVersion: number;
  toolVersion: string;
  configFingerprint?: string;
  entries: Record<string, CacheEntry>;
}

/** Compute SHA-256 hex digest for file contents. */
export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Persistent incremental analysis cache backed by a single JSON file. */
export class AnalysisCache {
  private readonly filePath: string;
  private readonly configFingerprint: string;
  private entries: Record<string, CacheEntry> = {};
  private dirty = false;
  public hits = 0;
  public misses = 0;

  constructor(cacheDir: string, configFingerprint = '') {
    this.filePath = join(cacheDir, `cache-v${CACHE_SCHEMA_VERSION}.json`);
    this.configFingerprint = configFingerprint;
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const payload = JSON.parse(raw) as Partial<CachePayload>;
      if (
        payload.schemaVersion === CACHE_SCHEMA_VERSION &&
        payload.toolVersion === getVersion() &&
        (payload.configFingerprint ?? '') === this.configFingerprint &&
        payload.entries &&
        typeof payload.entries === 'object'
      ) {
        this.entries = payload.entries;
      }
    } catch {
      // Missing or corrupted cache — start fresh cleanly.
      this.entries = {};
    }
  }

  /** Fast path: if size and mtimeMs are identical, return cached parse without reading disk. */
  getByStat(relativePath: string, size: number, mtimeMs: number): ParsedFile | null {
    const entry = this.entries[relativePath];
    if (entry && entry.size === size && entry.mtimeMs === mtimeMs) {
      this.hits += 1;
      return entry.parsed;
    }
    return null;
  }

  /** Secondary path: after reading file content, check if SHA-256 matches despite mtime drift. */
  getByHash(relativePath: string, size: number, mtimeMs: number, hash: string): ParsedFile | null {
    const entry = this.entries[relativePath];
    if (entry && entry.hash === hash) {
      entry.size = size;
      entry.mtimeMs = mtimeMs;
      this.dirty = true;
      this.hits += 1;
      return entry.parsed;
    }
    this.misses += 1;
    return null;
  }

  set(relativePath: string, size: number, mtimeMs: number, hash: string, parsed: ParsedFile): void {
    this.entries[relativePath] = { size, mtimeMs, hash, parsed };
    this.dirty = true;
  }

  /** Remove entries for files that no longer exist in the repository. */
  prune(validPaths: Set<string>): void {
    for (const key of Object.keys(this.entries)) {
      if (!validPaths.has(key)) {
        delete this.entries[key];
        this.dirty = true;
      }
    }
  }

  async save(): Promise<void> {
    if (!this.dirty) return;
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      const payload: CachePayload = {
        schemaVersion: CACHE_SCHEMA_VERSION,
        toolVersion: getVersion(),
        configFingerprint: this.configFingerprint,
        entries: this.entries,
      };
      const tmpPath = `${this.filePath}.${process.pid}.tmp`;
      await writeFile(tmpPath, JSON.stringify(payload), 'utf8');
      await rename(tmpPath, this.filePath);
      this.dirty = false;
    } catch {
      // Cache persistence is best-effort (e.g. read-only CI containers).
    }
  }
}
