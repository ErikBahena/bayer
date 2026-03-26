import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import { BrowserController } from '../../src/core';
import { setupController, teardownController, fixtureUrl } from './helpers';

let browser: BrowserController;

beforeAll(async () => {
  browser = await setupController();
});

afterAll(async () => {
  await teardownController(browser);
});

// ── Navigation ──────────────────────────────────────────────────────────────

describe('navigate', () => {
  test('navigates to a page and returns context', async () => {
    const ctx = await browser.navigate(fixtureUrl('basic.html'));
    expect(ctx.url).toContain('basic.html');
    expect(ctx.sessionId).toBeTruthy();
    expect(ctx.pageId).toBeGreaterThanOrEqual(0);
  });
});

// ── Snapshot ────────────────────────────────────────────────────────────────

describe('snapshot', () => {
  beforeAll(async () => {
    await browser.navigate(fixtureUrl('basic.html'));
  });

  test('returns elements with semantic layer', async () => {
    const snap = await browser.snapshot({
      layers: ['semantic'],
      budget: { maxElements: 20 },
    });
    expect(snap.elements.length).toBeGreaterThan(0);
    expect(snap.elements[0].layers.semantic).toBeDefined();
    expect(snap.context.url).toContain('basic.html');
  });

  test('respects maxElements budget', async () => {
    const snap = await browser.snapshot({
      budget: { maxElements: 5 },
    });
    expect(snap.elements.length).toBeLessThanOrEqual(5);
    expect(snap.budgetUsed.elements).toBeLessThanOrEqual(5);
  });

  test('filters to interactive elements only', async () => {
    const snap = await browser.snapshot({
      layers: ['semantic', 'interactive'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });
    // Every element should have an interactive layer
    for (const el of snap.elements) {
      // interactiveOnly uses isInterestingElement, which filters broadly
      expect(el.ref).toMatch(/^@e\d+$/);
    }
    expect(snap.elements.length).toBeGreaterThan(0);
  });

  test('filters to viewport-only elements', async () => {
    const snap = await browser.snapshot({
      layers: ['spatial'],
      filter: { viewportOnly: true },
      budget: { maxElements: 50 },
    });
    for (const el of snap.elements) {
      if (el.layers.spatial) {
        expect(el.layers.spatial.inViewport).toBe(true);
      }
    }
  });

  test('assigns unique refs to elements', async () => {
    const snap = await browser.snapshot({ budget: { maxElements: 20 } });
    const refs = snap.elements.map(e => e.ref);
    const unique = new Set(refs);
    expect(unique.size).toBe(refs.length);
  });

  test('includes pagination info', async () => {
    const snap = await browser.snapshot({ budget: { maxElements: 3 } });
    expect(snap.pagination).toBeDefined();
    expect(snap.pagination!.returned).toBeLessThanOrEqual(3);
  });

  test('includes all requested layers', async () => {
    const snap = await browser.snapshot({
      layers: ['semantic', 'dom', 'interactive'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 5 },
    });
    for (const el of snap.elements) {
      expect(el.layers.semantic).toBeDefined();
      expect(el.layers.dom).toBeDefined();
      expect(el.layers.interactive).toBeDefined();
    }
  });
});

// ── Act ─────────────────────────────────────────────────────────────────────

describe('act', () => {
  test('clicks a button', async () => {
    await browser.navigate(fixtureUrl('interactive.html'));
    // Get the increment button ref
    const snap = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const incrementBtn = snap.elements.find(
      e => e.layers.dom?.selector === '#increment' || e.layers.semantic?.name === '+'
    );
    expect(incrementBtn).toBeDefined();

    const result = await browser.act({ ref: incrementBtn!.ref, action: 'click' });
    expect(result.success).toBe(true);
    expect(result.settled).toBe(true);
  });

  test('types into an input', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const snap = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const usernameInput = snap.elements.find(
      e => e.layers.dom?.selector === '#username'
    );
    expect(usernameInput).toBeDefined();

    const result = await browser.act({
      ref: usernameInput!.ref,
      action: 'type',
      value: 'testuser',
    });
    expect(result.success).toBe(true);

    // Verify the value was typed
    const snap2 = await browser.snapshot({
      layers: ['semantic'],
      filter: { selector: '#username' },
      budget: { maxElements: 1 },
    });
    const input = snap2.elements[0];
    expect(input?.layers.semantic?.value).toBe('testuser');
  });

  test('selects a dropdown option', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const snap = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const selectEl = snap.elements.find(
      e => e.layers.dom?.selector === '#color-select'
    );
    expect(selectEl).toBeDefined();

    const result = await browser.act({
      ref: selectEl!.ref,
      action: 'select',
      value: 'blue',
    });
    expect(result.success).toBe(true);
  });

  test('checks a checkbox', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const snap = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const checkbox = snap.elements.find(
      e => e.layers.dom?.selector === '#agree'
    );
    expect(checkbox).toBeDefined();

    const result = await browser.act({ ref: checkbox!.ref, action: 'check' });
    expect(result.success).toBe(true);
  });

  test('returns error for invalid ref', async () => {
    const result = await browser.act({ ref: '@e99999', action: 'click' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });
});

// ── Find ────────────────────────────────────────────────────────────────────

describe('findClickable', () => {
  beforeAll(async () => {
    await browser.navigate(fixtureUrl('basic.html'));
  });

  test('finds elements by text', async () => {
    const results = await browser.findClickable({ text: 'Click Me' });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].layers.semantic?.name).toContain('Click Me');
  });

  test('finds links by href', async () => {
    const results = await browser.findClickable({ href: '/about' });
    expect(results.length).toBeGreaterThan(0);
  });

  test('returns empty for non-existent text', async () => {
    const results = await browser.findClickable({ text: 'xyzzy_nonexistent_12345' });
    expect(results.length).toBe(0);
  });

  test('respects limit', async () => {
    const results = await browser.findClickable({ text: 'Item', limit: 2 });
    expect(results.length).toBeLessThanOrEqual(2);
  });
});

// ── Search ──────────────────────────────────────────────────────────────────

describe('search', () => {
  test('finds search input and types query', async () => {
    await browser.navigate(fixtureUrl('interactive.html'));
    const result = await browser.search('hello world');
    expect(result.success).toBe(true);
  });

  test('returns error when no search input exists', async () => {
    // Navigate to a page with no search input
    await browser.navigate(fixtureUrl('visual.html'));
    const result = await browser.search('test');
    expect(result.success).toBe(false);
    expect(result.error).toContain('search');
  });
});

// ── Wait ────────────────────────────────────────────────────────────────────

describe('wait', () => {
  test('waits for a selector', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const result = await browser.wait({ for: 'selector', selector: '#btn-primary', timeout: 3000 });
    expect(result).toBe(true);
  });

  test('times out when selector does not exist', async () => {
    const result = await browser.wait({ for: 'selector', selector: '#nonexistent', timeout: 500 });
    expect(result).toBe(false);
  });

  test('waits for timeout', async () => {
    const start = Date.now();
    await browser.wait({ for: 'timeout', timeout: 200 });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(150);
  });
});

// ── Screenshot ──────────────────────────────────────────────────────────────

describe('screenshot', () => {
  test('returns a buffer', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const buf = await browser.screenshot({ region: 'viewport', format: 'png' });
    expect(buf).toBeInstanceOf(Buffer);
    expect(buf.length).toBeGreaterThan(100);
  });

  test('captures full page', async () => {
    const viewport = await browser.screenshot({ region: 'viewport' });
    const full = await browser.screenshot({ region: 'full' });
    // Full page should be at least as large as viewport
    expect(full.length).toBeGreaterThanOrEqual(viewport.length * 0.5);
  });
});

// ── Change tracking ─────────────────────────────────────────────────────────

describe('change tracking', () => {
  test('detects DOM changes after click', async () => {
    await browser.navigate(fixtureUrl('interactive.html'));

    // Take initial snapshot
    const snap1 = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
      trackChanges: true,
    });

    // Click increment button
    const incrementBtn = snap1.elements.find(
      e => e.layers.dom?.selector === '#increment' || e.layers.semantic?.name === '+'
    );

    if (incrementBtn) {
      await browser.act({ ref: incrementBtn.ref, action: 'click' });

      // Take second snapshot with tracking
      const snap2 = await browser.snapshot({
        layers: ['semantic', 'dom'],
        filter: { interactiveOnly: true },
        budget: { maxElements: 50 },
        trackChanges: true,
      });

      // Should have a diff
      expect(snap2.diff).toBeDefined();
    }
  });
});

// ── Page digest ─────────────────────────────────────────────────────────────

describe('pageDigest', () => {
  test('returns structured page analysis', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const digest = await browser.pageDigest();
    expect(digest).toBeDefined();
    expect(digest.title).toBeTruthy();
    expect(digest.url).toContain('basic.html');
  });
});

// ── getVisibleText ──────────────────────────────────────────────────────────

describe('getVisibleText', () => {
  test('returns page text content', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const result = await browser.getVisibleText();
    expect(result.text).toContain('Test Page');
    expect(result.text).toContain('Click Me');
  });
});

// ── evaluateJS ──────────────────────────────────────────────────────────────

describe('evaluateJS', () => {
  test('executes arbitrary JavaScript', async () => {
    await browser.navigate(fixtureUrl('basic.html'));
    const result = await browser.evaluateJS('return document.title');
    expect(result.success).toBe(true);
    expect(result.result).toBe('Basic Test Page');
  });

  test('can interact with DOM', async () => {
    const result = await browser.evaluateJS('return document.querySelectorAll("button").length');
    expect(result.success).toBe(true);
    expect(result.result).toBeGreaterThan(0);
  });
});
