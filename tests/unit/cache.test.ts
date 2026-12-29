import { afterEach, describe, expect, it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scanRepository } from '../../src/core/scanner.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

describe('incremental analysis cache', () => {
  it('achieves cache hits on unchanged scans and recovers from corrupt cache files', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({ name: 'cache-test', main: 'src/index.ts' }),
      'src/index.ts': `import { helper } from './helper.js'; export const x = helper();`,
      'src/helper.ts': `export function helper() { return 42; }`,
    });
    temps.push(dir);

    const first = await scanRepository(dir, { cache: true });
    expect(first.stats.cacheHits).toBe(0);
    expect(first.stats.cacheMisses).toBe(2);

    const second = await scanRepository(dir, { cache: true });
    expect(second.stats.cacheHits).toBe(2);
    expect(second.stats.cacheMisses).toBe(0);

    // Corrupt the cache file and verify RepoProbe gracefully recovers
    const cacheFile = join(dir, '.repoprobe-cache', 'cache-v1.json');
    await writeFile(cacheFile, '{not valid json!!!', 'utf8');
    const third = await scanRepository(dir, { cache: true });
    expect(third.stats.totalFiles).toBe(2);
    expect(third.stats.cacheMisses).toBe(2);

    // Changing repoprobe.config.json invalidates cache cleanly
    await writeFile(
      join(dir, 'repoprobe.config.json'),
      JSON.stringify({ thresholds: { minScore: 50 } }),
      'utf8',
    );
    const fourth = await scanRepository(dir, { cache: true });
    expect(fourth.stats.cacheHits).toBe(0);
    expect(fourth.stats.cacheMisses).toBe(2);

    // Modifying a source file invalidates only the changed file
    await writeFile(
      join(dir, 'src', 'helper.ts'),
      `export function helper() { return 99; }`,
      'utf8',
    );
    const fifth = await scanRepository(dir, { cache: true });
    expect(fifth.stats.cacheHits).toBe(1);
    expect(fifth.stats.cacheMisses).toBe(1);
  });
});
