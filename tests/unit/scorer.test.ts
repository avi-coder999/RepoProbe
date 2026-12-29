import { describe, expect, it } from 'vitest';
import { calculateHealthScore, evaluateGate, gradeForScore } from '../../src/core/scorer.js';
import { DEFAULT_CONFIG } from '../../src/utils/config.js';

describe('scorer & CI health gate', () => {
  it('assigns expected grades across score bands', () => {
    expect(gradeForScore(97)).toBe('A+');
    expect(gradeForScore(91)).toBe('A');
    expect(gradeForScore(82)).toBe('B');
    expect(gradeForScore(74)).toBe('C');
    expect(gradeForScore(63)).toBe('D');
    expect(gradeForScore(45)).toBe('F');
  });

  it('populates exact deduction and weighted contribution breakdowns', () => {
    const score = calculateHealthScore({
      totalFiles: 10,
      graph: { nodes: [], edges: [], cycles: [], hubs: [], orphanCount: 0 },
      deadCode: { entrypoints: [], unusedFiles: [], unusedExports: [], unusedDependencies: [] },
      bloat: {
        hotspots: [],
        heavyPackages: [],
        duplicateGroups: [],
        largeAssets: [],
        totalSourceBytes: 0,
        totalAssetBytes: 0,
      },
      security: {
        findings: [
          {
            ruleId: 'RP009',
            kind: 'secret',
            severity: 'high',
            title: 'Test high',
            message: 'masked',
            confidence: 95,
          },
        ],
        onlineAuditUsed: false,
        lockfilesFound: [],
        ecosystemsDetected: [],
      },
      thresholds: DEFAULT_CONFIG.thresholds,
    });

    const sec = score.categories.find((c) => c.name === 'security');
    expect(sec?.rawPenalty).toBe(18);
    expect(sec?.scale).toBe(60);
    expect(sec?.score).toBe(Math.round(100 * Math.exp(-18 / 60)));
    expect(sec?.deduction).toBe(100 - (sec?.score ?? 0));
    expect(sec?.weightedContribution).toBe(Number(((sec?.score ?? 0) * 0.15).toFixed(2)));
  });

  it('reports all violated CI gate thresholds', () => {
    const result = evaluateGate(
      { overall: 60, grade: 'D', categories: [], recommendations: [] },
      {
        nodes: [],
        edges: [],
        cycles: [
          {
            id: 'c1',
            files: ['a.ts', 'b.ts', 'a.ts'],
            isTypeOnly: false,
            severity: 'medium',
            sccSize: 2,
          },
        ],
        hubs: [],
        orphanCount: 0,
      },
      { entrypoints: [], unusedFiles: [], unusedExports: [], unusedDependencies: [] },
      [
        {
          ruleId: 'RP009',
          category: 'security',
          severity: 'critical',
          title: 'Secret',
          message: 'masked',
        },
      ],
      { ...DEFAULT_CONFIG.thresholds, minScore: 75, maxCycles: 0, failOn: 'high' },
    );

    expect(result.passed).toBe(false);
    expect(result.violations.map((v) => v.rule)).toEqual(['minScore', 'maxCycles', 'failOn:high']);
  });
});
