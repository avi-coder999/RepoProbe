import { describe, expect, it } from 'vitest';
import { compareSemver, parseSemver, satisfiesRange } from '../../src/utils/semver.js';

describe('semver utility', () => {
  it('parses npm, PyPI, and Go versions cleanly', () => {
    expect(parseSemver('^4.17.15')).toEqual({ major: 4, minor: 17, patch: 15, prerelease: '' });
    expect(parseSemver('v1.9.1')).toEqual({ major: 1, minor: 9, patch: 1, prerelease: '' });
    expect(parseSemver('>=2.31.0')).toEqual({ major: 2, minor: 31, patch: 0, prerelease: '' });
    expect(parseSemver('*')).toBeNull();
    expect(parseSemver('latest')).toBeNull();
  });

  it('compares and evaluates comparator ranges accurately', () => {
    expect(compareSemver(parseSemver('4.17.20')!, parseSemver('4.17.21')!)).toBe(-1);
    expect(satisfiesRange('^4.17.15', '<4.17.21')).toBe(true);
    expect(satisfiesRange('^4.17.21', '<4.17.21')).toBe(false);
    expect(satisfiesRange('1.2.5', '<1.2.6 || >=1.3.0 <1.3.2')).toBe(true);
    expect(satisfiesRange('1.3.1', '<1.2.6 || >=1.3.0 <1.3.2')).toBe(true);
    expect(satisfiesRange('1.3.2', '<1.2.6 || >=1.3.0 <1.3.2')).toBe(false);
  });
});
