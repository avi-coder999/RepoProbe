import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const execFileAsync = promisify(execFile);
const cliBin = resolve(process.cwd(), 'dist', 'cli.js');
const tsFixture = resolve(process.cwd(), 'examples', 'sample-ts-app');

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cliBin, ...args]);
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

describe('CLI end-to-end integration', () => {
  it('prints version and help cleanly', async () => {
    const ver = await runCli(['--version']);
    expect(ver.code).toBe(0);
    expect(ver.stdout.trim()).toBe('1.0.0');

    const help = await runCli(['--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('repoprobe pack');
  });

  it('supports JSON, SARIF, HTML, graph Mermaid/DOT, and --pack outputs', async () => {
    const outDir = await createTempRepo({});
    temps.push(outDir);

    const jsonRes = await runCli(['scan', tsFixture, '--format', 'json', '--no-cache']);
    expect(jsonRes.code).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      rootDir: string;
      score: { overall: number };
      graph: { nodes: Array<{ id: string }> };
    };
    expect(parsed.score.overall).toBeGreaterThan(0);
    expect(parsed.rootDir).toBe('.');
    expect(parsed.graph.nodes.every((n) => !n.id.includes('\\'))).toBe(true);

    const sarifRes = await runCli([tsFixture, '--sarif', '--no-cache']);
    expect(sarifRes.code).toBe(0);
    expect(JSON.parse(sarifRes.stdout).version).toBe('2.1.0');

    const htmlPath = join(outDir, 'dash.html');
    const htmlRes = await runCli([tsFixture, '--html', '-o', htmlPath, '--no-cache']);
    expect(htmlRes.code).toBe(0);
    const html = await readFile(htmlPath, 'utf8');
    expect(html).toContain('<!DOCTYPE html>');

    const packRes = await runCli([tsFixture, '--pack', '--format', 'xml', '--no-cache']);
    expect(packRes.code).toBe(0);
    expect(packRes.stdout).toContain('<repoprobe_context');

    const mmdRes = await runCli([
      'graph',
      tsFixture,
      '--format',
      'mermaid',
      '--cycles-only',
      '--no-cache',
    ]);
    expect(mmdRes.code).toBe(0);
    expect(mmdRes.stdout).toContain('flowchart LR');

    const dotRes = await runCli(['graph', tsFixture, '--format', 'dot', '--no-cache']);
    expect(dotRes.code).toBe(0);
    expect(dotRes.stdout).toContain('digraph RepoProbe');
  });

  it('returns exit code 1 on CI gate failure and exit code 2 on bad usage', async () => {
    const failGate = await runCli(['scan', tsFixture, '--ci', '--min-score', '99', '--no-cache']);
    expect(failGate.code).toBe(1);
    expect(failGate.stdout).toContain('CI Health Gate Failed');

    const badFlag = await runCli(['--definitely-unknown-flag']);
    expect(badFlag.code).toBe(2);

    const badPath = await runCli(['scan', join(tsFixture, 'does-not-exist-xyz')]);
    expect(badPath.code).toBe(2);
  });

  it('scaffolds repoprobe.config.json and GitHub workflow with init', async () => {
    const dir = await createTempRepo({});
    temps.push(dir);

    const res = await runCli(['init', dir, '--github-action']);
    expect(res.code).toBe(0);
    const cfg = JSON.parse(await readFile(join(dir, 'repoprobe.config.json'), 'utf8')) as {
      thresholds: { minScore: number };
    };
    expect(cfg.thresholds.minScore).toBe(70);
    const wf = await readFile(join(dir, '.github', 'workflows', 'repoprobe.yml'), 'utf8');
    expect(wf).toContain('upload-sarif');

    const dryDir = await createTempRepo({});
    temps.push(dryDir);
    const dryRes = await runCli(['init', dryDir, '--dry-run', '--github-action']);
    expect(dryRes.code).toBe(0);
    expect(dryRes.stderr).toContain('[dry-run]');
  });

  it('strips ANSI codes with --no-color and handles empty & malformed repos cleanly', async () => {
    const emptyDir = await createTempRepo({});
    temps.push(emptyDir);
    const emptyRes = await runCli(['scan', emptyDir, '--no-color', '--no-cache']);
    expect(emptyRes.code).toBe(0);
    // No ANSI escape codes when --no-color is passed
    expect(emptyRes.stdout.includes('\u001b[')).toBe(false);

    const brokenDir = await createTempRepo({
      'src/broken.ts': 'export function broken( { if (',
      'src/broken.py': 'def broken(:\n    from .. import',
      'src/broken.go': 'package main\nfunc broken( {',
    });
    temps.push(brokenDir);
    const brokenRes = await runCli(['scan', brokenDir, '--no-color', '--no-cache']);
    expect(brokenRes.code).toBe(0);
  });
});
