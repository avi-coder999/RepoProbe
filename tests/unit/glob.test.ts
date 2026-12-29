import { describe, expect, it } from 'vitest';
import { isIgnored, matchesAnyGlob, parseGitignore } from '../../src/utils/glob.js';

describe('glob & gitignore matcher', () => {
  it('matches wildcards, double-stars, and brace expansions', () => {
    expect(matchesAnyGlob('src/utils/helper.ts', ['src/**/*.ts'])).toBe(true);
    expect(matchesAnyGlob('src/index.ts', ['src/**/*.ts'])).toBe(true);
    expect(matchesAnyGlob('src/styles.css', ['**/*.{ts,tsx}'])).toBe(false);
    expect(matchesAnyGlob('src/App.tsx', ['**/*.{ts,tsx}'])).toBe(true);
    expect(matchesAnyGlob('foo.generated.ts', ['**/*.generated.*'])).toBe(true);
  });

  it('respects .gitignore directory rules and negation', () => {
    const rules = parseGitignore(
      ['# comment', 'node_modules/', '*.log', '!important.log', '/root-only.txt'].join('\n'),
    );
    expect(isIgnored('node_modules', true, rules)).toBe(true);
    expect(isIgnored('node_modules/pkg/index.js', false, rules)).toBe(true);
    expect(isIgnored('debug.log', false, rules)).toBe(true);
    expect(isIgnored('important.log', false, rules)).toBe(false);
    expect(isIgnored('root-only.txt', false, rules)).toBe(true);
    expect(isIgnored('sub/root-only.txt', false, rules)).toBe(false);
  });
});
