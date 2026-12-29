import { afterEach, describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';
import { generateContextPack } from '../../src/reporters/pack.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

describe('AI context packer', () => {
  it('generates Markdown and XML packs and respects token budgets', async () => {
    const files: Record<string, string> = {
      'package.json': JSON.stringify({ name: 'pack-demo', main: 'src/index.ts' }),
      'src/index.ts': `export function boot(name: string): string { return name; }`,
    };
    for (let i = 0; i < 20; i++) {
      files[`src/mod${i}.ts`] = Array.from(
        { length: 10 },
        (_, j) =>
          `export function fn_${i}_${j}(input: string, count: number): string { return input + count; }`,
      ).join('\n');
    }

    const dir = await createTempRepo(files);
    temps.push(dir);
    const report = await scanRepository(dir, { cache: false });

    const md = generateContextPack(report, { format: 'md', maxTokens: 12000 });
    expect(md.format).toBe('md');
    expect(md.content).toContain('# RepoProbe Context Pack: pack-demo');
    expect(md.content).toContain('export function boot');
    expect(md.filesIncluded).toBe(21);

    const xml = generateContextPack(report, { format: 'xml', maxTokens: 12000 });
    expect(xml.format).toBe('xml');
    expect(xml.content).toContain('<repoprobe_context project="pack-demo"');
    expect(xml.content).toContain('</repoprobe_context>');

    // Tight budget should trigger truncation gracefully
    const tight = generateContextPack(report, { format: 'md', maxTokens: 500 });
    expect(tight.truncated).toBe(true);
    expect(tight.filesIncluded).toBeLessThan(tight.filesTotal);
  });

  it('excludes sensitive files (.env, keys, .npmrc, credentials.json) from pack output', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({ name: 'secret-safe', main: 'src/index.ts' }),
      'src/index.ts': `export function hello() { return 'ok'; }`,
      '.env': 'DB_PASS=super-secret-value\n',
      'certs/server.key': 'PRIVATE-KEY-CONTENT',
      'credentials.json': '{"secret":"nope"}',
      '.npmrc': '//registry.npmjs.org/:_authToken=secret\n',
    });
    temps.push(dir);
    const report = await scanRepository(dir, { cache: false });

    const md = generateContextPack(report, { format: 'md', maxTokens: 12000 });
    expect(md.filesIncluded).toBe(1);
    expect(md.content).toContain('Safety Filter');
    expect(md.content).not.toContain('.env');
    expect(md.content).not.toContain('server.key');
    expect(md.content).not.toContain('credentials.json');
    expect(md.content).not.toContain('.npmrc');
    expect(md.content).not.toContain('super-secret-value');
    expect(md.content).not.toContain('PRIVATE-KEY-CONTENT');
  });
});
