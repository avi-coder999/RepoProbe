import { describe, expect, it } from 'vitest';
import { analyzePython } from '../../src/core/analyzers/python.js';

describe('Python analyzer', () => {
  it('parses multi-line imports, relative imports, __all__, functions, classes, and __main__', () => {
    const code = `
"""Module docstring with import fake_mod."""
import os, json as j
from .utils import (
    normalize_name,
    slugify as make_slug,
)

__all__ = ["Service", "run"]

class Service:
    """Primary service class."""
    def handle(self, item: str) -> str:
        return item

def _private():
    return None

def run(x: int) -> int:
    if x > 0 and x < 10:
        return x
    return 0

if __name__ == "__main__":
    run(1)
`;
    const parsed = analyzePython('app/main.py', code);
    expect(parsed.language).toBe('python');
    expect(parsed.imports.some((i) => i.source === 'os')).toBe(true);
    expect(parsed.imports.some((i) => i.source === 'json')).toBe(true);
    expect(parsed.imports.some((i) => i.source === '.utils')).toBe(true);
    expect(parsed.imports.some((i) => i.source === 'fake_mod')).toBe(false);
    expect(parsed.exports.map((e) => e.name)).toEqual(['Service', 'run']);
    expect(parsed.isEntrypointHint).toBe(true);
    expect(parsed.cyclomaticComplexity).toBeGreaterThanOrEqual(3);
  });
});
