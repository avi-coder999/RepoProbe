import { describe, expect, it } from 'vitest';
import { analyzeTypeScriptLike } from '../../src/core/analyzers/typescript.js';

describe('TypeScript/JavaScript AST analyzer', () => {
  it('extracts static, type-only, dynamic imports, CommonJS require, and re-exports', () => {
    const code = `
      import React, { useState } from 'react';
      import type { User } from './types.js';
      export { formatDate } from './date.js';
      export * from './helpers.js';
      const fs = require('node:fs');

      /** Greet a user by name. */
      export function greet(user: User, flag: boolean): string {
        if (flag && user.name) {
          return 'hi ' + user.name;
        }
        return 'hello';
      }

      export const loadLazy = () => import('./lazy.js');
      const unusedAny: any = 42;
      void React; void useState; void fs; void unusedAny;
    `;
    const parsed = analyzeTypeScriptLike('src/greet.ts', code);

    expect(parsed.language).toBe('typescript');
    expect(parsed.imports.some((i) => i.source === 'react' && !i.isTypeOnly)).toBe(true);
    expect(parsed.imports.some((i) => i.source === './types.js' && i.isTypeOnly)).toBe(true);
    expect(parsed.imports.some((i) => i.source === './lazy.js' && i.kind === 'dynamic')).toBe(true);
    expect(parsed.imports.some((i) => i.source === 'node:fs' && i.kind === 'require')).toBe(true);
    expect(parsed.reExports).toHaveLength(2);
    expect(
      parsed.exports.some((e) => e.name === 'greet' && e.doc === 'Greet a user by name.'),
    ).toBe(true);
    expect(parsed.exports.some((e) => e.name === 'loadLazy')).toBe(true);
    expect(parsed.anyCount).toBe(1);
    expect(parsed.cyclomaticComplexity).toBeGreaterThanOrEqual(3);
  });

  it('ignores imports inside comments and strings', () => {
    const code = `
      // import fake from './nope';
      const msg = "import alsoFake from './nope2'";
      export const ok = msg;
    `;
    const parsed = analyzeTypeScriptLike('src/safe.ts', code);
    expect(parsed.imports).toHaveLength(0);
    expect(parsed.exports.map((e) => e.name)).toEqual(['ok']);
  });
});
