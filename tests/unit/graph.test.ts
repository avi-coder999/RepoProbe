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

describe('dependency graph & circular dependencies', () => {
  it('detects 3-node runtime cycles separately from type-only cycles', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({ name: 'cycle-test', main: 'src/index.ts' }),
      'src/index.ts': `import { a } from './a.js'; import type { T1 } from './t1.js'; export { a }; export type { T1 };`,
      'src/a.ts': `import { b } from './b.js'; export const a = () => b();`,
      'src/b.ts': `import { c } from './c.js'; export const b = () => c();`,
      'src/c.ts': `import { a } from './a.js'; export const c = () => a();`,
      'src/t1.ts': `import type { T2 } from './t2.js'; export interface T1 { child?: T2; }`,
      'src/t2.ts': `import type { T1 } from './t1.js'; export interface T2 { parent?: T1; }`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });
    const runtime = report.graph.cycles.filter((c) => !c.isTypeOnly);
    const typeOnly = report.graph.cycles.filter((c) => c.isTypeOnly);

    expect(runtime).toHaveLength(1);
    expect(runtime[0]?.sccSize).toBe(3);
    expect(runtime[0]?.severity).toBe('high');
    expect(typeOnly).toHaveLength(1);
    expect(typeOnly[0]?.sccSize).toBe(2);
    expect(typeOnly[0]?.severity).toBe('low');
    expect(report.graph.edges.some((e) => e.isCircular)).toBe(true);
  });

  it('detects direct self-imports (a -> a) without infinite loops', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({ name: 'self-cycle', main: 'src/self.ts' }),
      'src/self.ts': `import { ping } from './self.js'; export function ping(): number { return typeof ping === 'function' ? 1 : 0; }`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });
    expect(report.graph.cycles).toHaveLength(1);
    expect(report.graph.cycles[0]?.files).toEqual(['src/self.ts', 'src/self.ts']);
  });
});
