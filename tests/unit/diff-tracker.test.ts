import { test, expect, describe, beforeEach } from 'bun:test';
import { DiffTracker } from '../../src/core/DiffTracker';
import type { SnapshotResponse, BrowserElement, ElementRef } from '../../src/types';

// Helper to build a minimal snapshot
function makeSnapshot(elements: Partial<BrowserElement>[]): SnapshotResponse {
  return {
    context: { sessionId: 's1', pageId: 1, mutationEpoch: 1, url: 'http://test', title: 'Test' },
    elements: elements.map((e, i) => ({
      ref: e.ref ?? (`@e${i + 1}` as ElementRef),
      refStatus: { ref: e.ref ?? (`@e${i + 1}` as ElementRef), validSinceEpoch: 0, status: 'stable' as const },
      layers: e.layers ?? {},
    })),
    budgetUsed: { elements: elements.length, tokensEstimate: 100 },
  };
}

// Helper to build an element with selector (used as diff key)
function el(selector: string, overrides: Partial<BrowserElement['layers']> = {}): Partial<BrowserElement> {
  return {
    layers: {
      dom: { tag: 'div', selector, xpath: '', attributes: {}, depth: 1 },
      ...overrides,
    },
  };
}

describe('DiffTracker', () => {
  let dt: DiffTracker;

  beforeEach(() => {
    dt = new DiffTracker();
  });

  describe('recordSnapshot / hasPreviousSnapshot', () => {
    test('starts with no previous snapshot', () => {
      expect(dt.hasPreviousSnapshot()).toBe(false);
    });

    test('has previous snapshot after recording', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      expect(dt.hasPreviousSnapshot()).toBe(true);
    });

    test('reset clears previous snapshot', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      dt.reset();
      expect(dt.hasPreviousSnapshot()).toBe(false);
    });
  });

  describe('computeDiff — added elements', () => {
    test('detects added elements', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      const diff = dt.computeDiff(makeSnapshot([el('#a'), el('#b')]));
      expect(diff.added.length).toBe(1);
      expect(diff.summary.addedCount).toBe(1);
    });

    test('all elements are "added" on first diff (no prior snapshot keys match)', () => {
      dt.recordSnapshot(makeSnapshot([])); // empty
      const diff = dt.computeDiff(makeSnapshot([el('#a'), el('#b')]));
      expect(diff.added.length).toBe(2);
    });
  });

  describe('computeDiff — removed elements', () => {
    test('detects removed elements', () => {
      dt.recordSnapshot(makeSnapshot([el('#a'), el('#b')]));
      const diff = dt.computeDiff(makeSnapshot([el('#a')]));
      expect(diff.removed.length).toBe(1);
      expect(diff.summary.removedCount).toBe(1);
    });
  });

  describe('computeDiff — modified elements', () => {
    test('detects semantic name change', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'button', selector: '#btn', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'button', name: 'Submit', description: null, state: ['enabled'], value: null },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'button', selector: '#btn', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'button', name: 'Submit Form', description: null, state: ['enabled'], value: null },
        },
      }]));

      expect(diff.modified.length).toBe(1);
      expect(diff.modified[0].changes?.semantic?.before.name).toBe('Submit');
      expect(diff.modified[0].changes?.semantic?.after.name).toBe('Submit Form');
    });

    test('detects semantic value change', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'input', selector: '#in', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'textbox', name: 'Name', description: null, state: ['enabled'], value: '' },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'input', selector: '#in', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'textbox', name: 'Name', description: null, state: ['enabled'], value: 'hello' },
        },
      }]));

      expect(diff.modified.length).toBe(1);
      expect(diff.modified[0].changes?.semantic?.after.value).toBe('hello');
    });

    test('detects semantic state change', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'button', selector: '#btn', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'button', name: 'Go', description: null, state: ['enabled'], value: null },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'button', selector: '#btn', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'button', name: 'Go', description: null, state: ['disabled'], value: null },
        },
      }]));

      expect(diff.modified.length).toBe(1);
      expect(diff.modified[0].changes?.semantic?.before.state).toEqual(['enabled']);
      expect(diff.modified[0].changes?.semantic?.after.state).toEqual(['disabled']);
    });

    test('detects spatial movement (>10px)', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 10, y: 10, width: 100, height: 40 }, inViewport: true, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 25, y: 25, width: 100, height: 40 }, inViewport: true, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      expect(diff.modified.length).toBe(1);
      expect(diff.modified[0].changes?.moved).toBe(true);
    });

    test('ignores spatial movement <=10px', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 10, y: 10, width: 100, height: 40 }, inViewport: true, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 15, y: 15, width: 100, height: 40 }, inViewport: true, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      expect(diff.modified.length).toBe(0);
    });

    test('detects visibility change', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 10, y: 10, width: 100, height: 40 }, inViewport: true, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          spatial: { bbox: { x: 10, y: 10, width: 100, height: 40 }, inViewport: false, occludedBy: null, zLayer: 0, stackingContext: null },
        },
      }]));

      expect(diff.modified.length).toBe(1);
      expect(diff.modified[0].changes?.visibilityChanged).toBe('disappeared');
    });

    test('no changes when nothing changed', () => {
      const snap = makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#d', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'generic', name: 'Test', description: null, state: ['enabled'], value: null },
        },
      }]);
      dt.recordSnapshot(snap);
      const diff = dt.computeDiff(snap);
      expect(diff.modified.length).toBe(0);
      expect(diff.added.length).toBe(0);
      expect(diff.removed.length).toBe(0);
    });
  });

  describe('computeDiff — significant changes', () => {
    test('detects modal_opened when dialog is added', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#modal', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'dialog', name: 'Modal', description: null, state: ['enabled'], value: null },
        },
      }]));
      expect(diff.summary.significantChanges).toContain('modal_opened');
    });

    test('detects modal_closed when dialog is removed', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#modal', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'dialog', name: 'Modal', description: null, state: ['enabled'], value: null },
        },
      }]));
      const diff = dt.computeDiff(makeSnapshot([]));
      expect(diff.summary.significantChanges).toContain('modal_closed');
    });

    test('detects alert_appeared', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#alert', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'alert', name: 'Error', description: null, state: ['enabled'], value: null },
        },
      }]));
      expect(diff.summary.significantChanges).toContain('alert_appeared');
    });

    test('detects alert_dismissed', () => {
      dt.recordSnapshot(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#alert', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'alert', name: 'Error', description: null, state: ['enabled'], value: null },
        },
      }]));
      const diff = dt.computeDiff(makeSnapshot([]));
      expect(diff.summary.significantChanges).toContain('alert_dismissed');
    });

    test('detects list_updated when 3+ listitems added', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const items = Array.from({ length: 4 }, (_, i) => ({
        layers: {
          dom: { tag: 'li', selector: `li:nth-child(${i + 1})`, xpath: '', attributes: {}, depth: 2 },
          semantic: { role: 'listitem', name: `Item ${i}`, description: null, state: ['enabled'], value: null },
        },
      }));
      const diff = dt.computeDiff(makeSnapshot(items));
      expect(diff.summary.significantChanges).toContain('list_updated');
    });
  });

  describe('computeDiff updates internal state', () => {
    test('second diff compares against the first diff result', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      dt.computeDiff(makeSnapshot([el('#a'), el('#b')])); // adds #b
      const diff2 = dt.computeDiff(makeSnapshot([el('#a'), el('#b'), el('#c')])); // adds #c
      expect(diff2.added.length).toBe(1); // only #c is new
    });
  });

  describe('getChangeSummary', () => {
    test('returns "none" when no changes', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      const diff = dt.computeDiff(makeSnapshot([el('#a')]));
      const summary = dt.getChangeSummary(diff);
      expect(summary.level).toBe('none');
    });

    test('returns "minor" for small changes', () => {
      dt.recordSnapshot(makeSnapshot([el('#a')]));
      const diff = dt.computeDiff(makeSnapshot([el('#a'), el('#b')]));
      const summary = dt.getChangeSummary(diff);
      expect(summary.level).toBe('minor');
    });

    test('returns "major" for significant changes (modal)', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const diff = dt.computeDiff(makeSnapshot([{
        layers: {
          dom: { tag: 'div', selector: '#modal', xpath: '', attributes: {}, depth: 1 },
          semantic: { role: 'dialog', name: 'M', description: null, state: ['enabled'], value: null },
        },
      }]));
      const summary = dt.getChangeSummary(diff);
      expect(summary.level).toBe('major');
      expect(summary.hint).toBe('modal_opened');
    });

    test('returns "major" for >5 added elements', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const many = Array.from({ length: 6 }, (_, i) => el(`#el${i}`));
      const diff = dt.computeDiff(makeSnapshot(many));
      const summary = dt.getChangeSummary(diff);
      expect(summary.level).toBe('major');
      expect(summary.hint).toBe('significant_dom_change');
    });

    test('counts new interactive elements', () => {
      dt.recordSnapshot(makeSnapshot([]));
      const diff = dt.computeDiff(makeSnapshot([
        {
          layers: {
            dom: { tag: 'button', selector: '#btn', xpath: '', attributes: {}, depth: 1 },
            semantic: { role: 'button', name: 'Click', description: null, state: ['enabled'], value: null },
          },
        },
        {
          layers: {
            dom: { tag: 'a', selector: '#link', xpath: '', attributes: {}, depth: 1 },
            semantic: { role: 'link', name: 'Go', description: null, state: ['enabled'], value: null },
          },
        },
      ]));
      const summary = dt.getChangeSummary(diff);
      expect(summary.newInteractiveCount).toBe(2);
    });
  });
});
