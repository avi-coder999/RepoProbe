import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';

const examplesDir = resolve(process.cwd(), 'examples');

describe('fixture repository scans', () => {
  it('detects cycles, dead code, bloat, and security issues in sample-ts-app', async () => {
    const report = await scanRepository(resolve(examplesDir, 'sample-ts-app'), { cache: false });

    expect(report.languages[0]?.language).toBe('typescript');
    expect(report.graph.cycles.filter((c) => !c.isTypeOnly)).toHaveLength(1);
    expect(report.graph.cycles.filter((c) => c.isTypeOnly)).toHaveLength(1);
    expect(report.deadCode.unusedFiles.map((f) => f.file)).toContain('src/legacy/oldFormatter.ts');
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('calculateLegacyDiscount');
    expect(report.deadCode.unusedExports.map((e) => e.name)).not.toContain('formatCurrency');
    expect(report.deadCode.unusedDependencies.map((d) => d.name)).toEqual(
      expect.arrayContaining(['node-fetch', 'uuid']),
    );
    expect(report.bloat.heavyPackages.some((p) => p.name === 'moment')).toBe(true);
    expect(report.security.findings.some((f) => f.advisoryId === 'CVE-2021-23337')).toBe(true);
  });

  it('detects cycles, dead code, and advisories in sample-python-app', async () => {
    const report = await scanRepository(resolve(examplesDir, 'sample-python-app'), {
      cache: false,
    });

    expect(report.languages[0]?.language).toBe('python');
    expect(report.graph.cycles).toHaveLength(1);
    expect(report.deadCode.unusedFiles.map((f) => f.file)).toContain('app/legacy_helpers.py');
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('unused_user_formatter');
    // Deduplicated across pyproject.toml & requirements.txt
    expect(report.deadCode.unusedDependencies.filter((d) => d.name === 'pandas')).toHaveLength(1);
    expect(report.security.findings.some((f) => f.advisoryId === 'CVE-2020-14343')).toBe(true);
  });

  it('detects package cycles, unused exports, and deprecated modules in sample-go-app', async () => {
    const report = await scanRepository(resolve(examplesDir, 'sample-go-app'), { cache: false });

    expect(report.languages[0]?.language).toBe('go');
    expect(report.graph.cycles).toHaveLength(1);
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('UnusedHelper');
    expect(report.deadCode.unusedExports.map((e) => e.name)).not.toContain('FormatID');
    expect(report.security.findings.some((f) => f.advisoryId === 'GO-2020-0017')).toBe(true);
  });
});
