import { afterEach, describe, expect, it } from 'vitest';
import { scanRepository } from '../../src/core/scanner.js';
import { createTempRepo, removeTempRepo } from '../helpers.js';

const temps: string[] = [];
afterEach(async () => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) await removeTempRepo(dir);
  }
});

describe('real-world multi-file edge cases & false-positive checks', () => {
  it('handles TS/JS barrels, type imports, TSX, dynamic imports, tsconfig paths, CJS require, cycles, and comment/string sinks', async () => {
    const dir = await createTempRepo({
      'package.json': JSON.stringify({
        name: 'ts-edge-cases',
        main: 'src/index.ts',
        dependencies: { react: '^18.2.0', 'unused-runtime': '^1.0.0' },
        devDependencies: { typescript: '^5.9.0', vitest: '^3.0.0' },
      }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@/*': ['src/*'] },
          jsx: 'react-jsx',
        },
      }),
      'src/index.ts': `
        import { App } from '@/App.js';
        import { usedViaBarrel } from '@/utils/index.js';
        import type { SharedConfig } from '@/types.js';
        const cjs = require('./legacyCjs.cjs');
        export function start(cfg: SharedConfig) {
          const lazy = () => import('./lazy.js');
          return [App, usedViaBarrel(cfg.name), cjs.legacyValue, lazy];
        }
      `,
      'src/App.tsx': `
        import React from 'react';
        import { a } from './cycle/a.js';
        import { selfFn } from './selfLoop.js';
        export function App() {
          // Mentioning eval(x) in a comment must NOT trigger a sink finding
          const warning = "Never call eval('user_input') or new Function() in production";
          /* inline block eval(danger) */
          return React.createElement('div', null, warning, a(), selfFn());
        }
      `,
      'src/types.ts': `export interface SharedConfig { name: string; }`,
      'src/utils/index.ts': `export { usedViaBarrel } from './core.js';`,
      'src/utils/core.ts': `
        export function usedViaBarrel(s: string) { return s.trim(); }
        export function unusedHelper() { return 'dead'; }
      `,
      'src/lazy.ts': `export const loadedDynamically = true;`,
      'src/legacyCjs.cjs': `module.exports = { legacyValue: 7 };`,
      'src/cycle/a.ts': `import { b } from './b.js'; export const a = () => b();`,
      'src/cycle/b.ts': `import { c } from './c.js'; export const b = () => c();`,
      'src/cycle/c.ts': `import { a } from './a.js'; export const c = () => a();`,
      'src/selfLoop.ts': `import { selfFn } from './selfLoop.js'; export function selfFn(): number { return selfFn ? 1 : 0; }`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });

    // Expected findings
    const runtimeCycles = report.graph.cycles.filter((c) => !c.isTypeOnly);
    expect(runtimeCycles.some((c) => c.sccSize === 3)).toBe(true);
    expect(runtimeCycles.some((c) => c.files.includes('src/selfLoop.ts') && c.sccSize === 1)).toBe(
      true,
    );
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('unusedHelper');
    expect(report.deadCode.unusedDependencies.map((d) => d.name)).toEqual(['unused-runtime']);

    // Expected non-findings (false-positive checks)
    expect(report.deadCode.unusedFiles.map((f) => f.file)).not.toContain('src/lazy.ts');
    expect(report.deadCode.unusedFiles.map((f) => f.file)).not.toContain('src/legacyCjs.cjs');
    expect(report.deadCode.unusedExports.map((e) => e.name)).not.toContain('usedViaBarrel');
    expect(report.deadCode.unusedDependencies.map((d) => d.name)).not.toContain('typescript');
    expect(report.deadCode.unusedDependencies.map((d) => d.name)).not.toContain('vitest');
    expect(report.security.findings.filter((f) => f.kind === 'sink')).toHaveLength(0);
  });

  it('handles Python __init__.py re-exports, relative imports, __main__, unused helpers, and cycles', async () => {
    const dir = await createTempRepo({
      'pyproject.toml': `[project]\nname = "py-edge"\ndependencies = ["requests>=2.31.0"]\n`,
      'pkg/main.py': `
from pkg.helpers import clean
from pkg.loop_a import fn_a

def run():
    return clean(fn_a())

if __name__ == "__main__":
    print(run())
`,
      'pkg/helpers/__init__.py': `from .text import clean\n\n__all__ = ["clean"]\n`,
      'pkg/helpers/text.py': `
import requests

def clean(value: str) -> str:
    # Avoid subprocess.run(cmd, shell=True) in comments
    note = "do not use pickle.loads(data)"
    _ = requests
    return f"{value.strip()} ({note})"

def unused_helper() -> str:
    return "never-called"
`,
      'pkg/loop_a.py': `from .loop_b import fn_b\n\ndef fn_a():\n    return fn_b()\n`,
      'pkg/loop_b.py': `from .loop_a import fn_a\n\ndef fn_b():\n    return str(fn_a)\n`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });

    expect(report.graph.cycles).toHaveLength(1);
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('unused_helper');
    expect(report.deadCode.unusedExports.map((e) => e.name)).not.toContain('clean');
    expect(report.deadCode.unusedFiles).toHaveLength(0);
    expect(report.deadCode.unusedDependencies).toHaveLength(0);
    expect(report.security.findings.filter((f) => f.kind === 'sink')).toHaveLength(0);
  });

  it('handles Go multi-file packages, internal/ imports, blank imports, init(), and avoids fake same-package cycles', async () => {
    const dir = await createTempRepo({
      'go.mod': `module example.invalid/acme\n\ngo 1.22\n`,
      'go.sum': '',
      'cmd/app/main.go': `
package main

import (
\t_ "net/http/pprof"
\t"example.invalid/acme/internal/svc"
)

func init() {}

func main() {
\t_ = svc.Run()
}
`,
      'internal/svc/svc.go': `
package svc

func Run() string {
\treturn helperFromSibling()
}
`,
      'internal/svc/helper.go': `
package svc

func init() {}

func helperFromSibling() string {
\treturn "ok"
}

func UnusedExport() string {
\treturn "dead"
}
`,
    });
    temps.push(dir);

    const report = await scanRepository(dir, { cache: false });

    // Multi-file same-package calls MUST NOT trigger circular dependencies or dead sibling files
    expect(report.graph.cycles).toHaveLength(0);
    expect(report.deadCode.unusedFiles).toHaveLength(0);
    expect(report.deadCode.unusedExports.map((e) => e.name)).toContain('UnusedExport');
    expect(report.deadCode.unusedExports.map((e) => e.name)).not.toContain('Run');
  });
});
