import { afterEach, describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';
import { renderHtmlReport } from '../../src/reporters/html.js';
import { safeJsonForHtml } from '../../src/reporters/dashboard/template.js';
import { renderSarifReport } from '../../src/reporters/sarif.js';
import { renderGraphDot, renderGraphMermaid } from '../../src/reporters/graph.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const d = temps.pop();
    if (d) await removeTempRepo(d);
  }
});

describe('SARIF, HTML, and Graph reporters', () => {
  it('outputs valid SARIF v2.1.0, self-contained HTML, DOT, and Mermaid', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({ name: 'report-demo', main: 'src/index.ts' }),
      'src/index.ts': `import { a } from './a.js'; export const main = a;`,
      'src/a.ts': `import { b } from './b.js'; export const a = () => b();`,
      'src/b.ts': `import { a } from './a.js'; export const b = () => a();`,
    });
    temps.push(dir);
    const report = await scanRepository(dir, { cache: false });

    const sarif = JSON.parse(renderSarifReport(report)) as {
      version: string;
      runs: Array<{
        tool: { driver: { name: string; rules: unknown[] } };
        results: Array<{ ruleId: string }>;
      }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]?.tool.driver.name).toBe('RepoProbe');
    expect(sarif.runs[0]?.tool.driver.rules.length).toBeGreaterThanOrEqual(8);
    expect(sarif.runs[0]?.results.some((r) => r.ruleId === 'RP001')).toBe(true);

    const html = renderHtmlReport(report);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('id="repoprobe-data"');
    expect(html).toContain('id="dep-canvas"');
    // Offline-safe: no external CDN script/stylesheet links
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);

    const dot = renderGraphDot(report, true);
    expect(dot).toContain('digraph RepoProbe');
    expect(dot).toContain('src/a.ts');

    const mermaid = renderGraphMermaid(report, true);
    expect(mermaid).toContain('flowchart LR');
    expect(mermaid).toContain('==>');
  });

  it('escapes closing script tags and malicious filenames safely in HTML', async () => {
    const encoded = safeJsonForHtml({ danger: '</script><img src=x onerror=alert(1)>' });
    expect(encoded).not.toContain('</script>');
    expect(encoded).toContain('\\u003c/script\\u003e');

    const dir = await createTempRepo({
      'package.json': JSON.stringify({
        name: '</script><img src=x onerror=alert(1)>',
        main: 'src/index.ts',
      }),
      'src/index.ts': `export const x = 1;`,
    });
    temps.push(dir);
    const report = await scanRepository(dir, { cache: false });
    const html = renderHtmlReport(report);
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;/script&gt;&lt;img');
  });
});
