import { afterEach, describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';
import { redactSnippet } from '../../src/core/analyzers/security.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

describe('bloat & security analysis', () => {
  it('flags heavy packages, duplicates, advisories, dangerous sinks, and redacts secrets', async () => {
    // Construct synthetic key at runtime so static scanners do not flag test source.
    const fakeAwsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const dir = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'sec-bloat-test',
        main: 'src/index.ts',
        dependencies: {
          moment: '^2.29.4',
          dayjs: '^1.11.0',
          lodash: '^4.17.15',
          'some-unpinned': '*',
        },
      }),
      'src/index.ts': `
        import moment from 'moment';
        import dayjs from 'dayjs';
        import _ from 'lodash';
        export const k = "${fakeAwsKey}";
        export function run(code: string) {
          return [moment().valueOf(), dayjs().valueOf(), _.uniq([1, 1]), eval(code)];
        }
      `,
      'assets/big.bin': Buffer.alloc(520 * 1024, 1),
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });

    expect(report.bloat.heavyPackages.some((p) => p.name === 'moment')).toBe(true);
    expect(
      report.bloat.duplicateGroups.some(
        (g) => g.packages.includes('moment') && g.packages.includes('dayjs'),
      ),
    ).toBe(true);
    expect(report.bloat.largeAssets).toHaveLength(1);

    expect(report.security.findings.some((f) => f.advisoryId === 'CVE-2021-23337')).toBe(true);
    expect(
      report.security.findings.some(
        (f) => f.kind === 'specifier' && f.packageName === 'some-unpinned',
      ),
    ).toBe(true);
    expect(report.security.findings.some((f) => f.kind === 'sink')).toBe(true);

    const secretFinding = report.security.findings.find((f) => f.kind === 'secret');
    expect(secretFinding).toBeDefined();
    // Ensure raw key value is NEVER leaked into the report message!
    expect(secretFinding?.message).not.toContain(fakeAwsKey);
    expect(redactSnippet(`token="${fakeAwsKey}"`, fakeAwsKey)).toContain('AKIA••••••');
  });
});
