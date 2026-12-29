import { afterEach, describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

describe('dead code & barrel propagation', () => {
  it('propagates usage through barrel files and flags dead files, exports, and deps', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'dc-test',
        main: 'src/index.ts',
        dependencies: { 'used-pkg': '^1.0.0', 'unused-pkg': '^2.0.0' },
      }),
      'src/index.ts': `import { usedFn } from './utils/index.js'; export const main = usedFn();`,
      'src/utils/index.ts': `export * from './math.js';`,
      'src/utils/math.ts': `import dep from 'used-pkg'; export function usedFn() { return dep; } export function deadFn() { return 0; }`,
      'src/orphan.ts': `export const ghost = 123;`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });

    expect(report.deadCode.unusedFiles.map((f) => f.file)).toEqual(['src/orphan.ts']);
    expect(report.deadCode.unusedFiles[0]?.confidence).toBeGreaterThanOrEqual(85);
    expect(report.deadCode.unusedExports.map((e) => e.name)).toEqual(['deadFn']);
    expect(report.deadCode.unusedDependencies.map((d) => d.name)).toEqual(['unused-pkg']);
  });
});
