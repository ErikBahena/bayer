import { test, expect, describe, beforeEach } from 'bun:test';
import { ScreenshotAdvisor } from '../../src/core/ScreenshotAdvisor';
import type { SnapshotResponse, ElementRef } from '../../src/types';

function makeSnapshot(elements: Array<{
  ref?: ElementRef;
  role?: string;
  name?: string | null;
}>): SnapshotResponse {
  return {
    context: { sessionId: 's1', pageId: 1, mutationEpoch: 1, url: 'http://test', title: 'Test' },
    elements: elements.map((e, i) => ({
      ref: e.ref ?? (`@e${i + 1}` as ElementRef),
      refStatus: { ref: e.ref ?? (`@e${i + 1}` as ElementRef), validSinceEpoch: 0, status: 'stable' as const },
      layers: {
        semantic: {
          role: e.role ?? 'generic',
          name: e.name ?? null,
          description: null,
          state: ['enabled'],
          value: null,
        },
      },
    })),
    budgetUsed: { elements: elements.length, tokensEstimate: 100 },
  };
}

describe('ScreenshotAdvisor', () => {
  let advisor: ScreenshotAdvisor;

  beforeEach(() => {
    advisor = new ScreenshotAdvisor();
  });

  describe('recordFailedAction', () => {
    test('returns null on first failure', () => {
      const result = advisor.recordFailedAction('@e1');
      expect(result).toBeNull();
    });

    test('returns suggestion on second consecutive failure for same ref', () => {
      advisor.recordFailedAction('@e1');
      const result = advisor.recordFailedAction('@e1');
      expect(result).not.toBeNull();
      expect(result!.reason).toBe('repeated_failures');
      expect(result!.priority).toBe('high');
      expect(result!.elementRef).toBe('@e1');
    });

    test('resets count when different ref fails', () => {
      advisor.recordFailedAction('@e1');
      const result = advisor.recordFailedAction('@e2'); // different ref
      expect(result).toBeNull();
    });

    test('returns suggestion on third+ failure too', () => {
      advisor.recordFailedAction('@e1');
      advisor.recordFailedAction('@e1');
      const result = advisor.recordFailedAction('@e1');
      expect(result).not.toBeNull();
    });
  });

  describe('recordSuccessfulAction', () => {
    test('clears failure tracking', () => {
      advisor.recordFailedAction('@e1');
      advisor.recordSuccessfulAction();
      // Next failure on same ref should be count=1 again → null
      const result = advisor.recordFailedAction('@e1');
      expect(result).toBeNull();
    });
  });

  describe('analyzeSnapshot', () => {
    test('suggests screenshot for chart/graph named elements', () => {
      const snap = makeSnapshot([
        { name: 'Sales chart Q1', role: 'img' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.length).toBeGreaterThanOrEqual(1);
      expect(suggestions.some(s => s.reason === 'chart_graph')).toBe(true);
    });

    test('suggests screenshot for graph named elements', () => {
      const snap = makeSnapshot([
        { name: 'Revenue graph', role: 'img' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.some(s => s.reason === 'chart_graph')).toBe(true);
    });

    test('suggests screenshot for diagram named elements', () => {
      const snap = makeSnapshot([
        { name: 'Architecture diagram', role: 'img' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.some(s => s.reason === 'chart_graph')).toBe(true);
    });

    test('flags images without alt text', () => {
      const snap = makeSnapshot([
        { name: null, role: 'img' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.some(s => s.reason === 'image_no_alt')).toBe(true);
    });

    test('does not flag images with alt text', () => {
      const snap = makeSnapshot([
        { name: 'Photo of sunset', role: 'img' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.some(s => s.reason === 'image_no_alt')).toBe(false);
    });

    test('returns empty suggestions for plain elements', () => {
      const snap = makeSnapshot([
        { name: 'Submit', role: 'button' },
        { name: 'Home', role: 'link' },
      ]);
      const suggestions = advisor.analyzeSnapshot(snap);
      expect(suggestions.length).toBe(0);
    });
  });

  describe('reset', () => {
    test('clears all failure tracking', () => {
      advisor.recordFailedAction('@e1');
      advisor.reset();
      // Should start fresh
      const result = advisor.recordFailedAction('@e1');
      expect(result).toBeNull();
    });
  });
});
