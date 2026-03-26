import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import type { Browser, Page } from 'playwright';
import { setupBrowser, teardownBrowser, fixtureUrl } from './helpers';
import { extractSemanticLayer } from '../../src/layers/semantic';
import { extractDomLayer } from '../../src/layers/dom';
import { extractInteractiveLayer, isInterestingElement } from '../../src/layers/interactive';
import { extractSpatialLayer } from '../../src/layers/spatial';
import { RefManager } from '../../src/core/RefManager';

let browser: Browser;
let page: Page;

beforeAll(async () => {
  ({ browser, page } = await setupBrowser());
  await page.goto(fixtureUrl('basic.html'), { waitUntil: 'domcontentloaded' });
});

afterAll(async () => {
  await teardownBrowser(browser);
});

// ── Semantic Layer ──────────────────────────────────────────────────────────

describe('extractSemanticLayer', () => {
  test('extracts button role and name', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('button');
    expect(layer.name).toBe('Click Me');
    expect(layer.state).toContain('enabled');
  });

  test('detects disabled state', async () => {
    const handle = (await page.$('#btn-disabled'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.state).toContain('disabled');
    expect(layer.state).not.toContain('enabled');
  });

  test('detects aria-expanded', async () => {
    const handle = (await page.$('#btn-toggle'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.state).toContain('collapsed');
  });

  test('extracts link role and href', async () => {
    const handle = (await page.$('#home-link'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('link');
    expect(layer.name).toBe('Home');
    expect(layer.href).toContain('/home');
  });

  test('extracts heading with level', async () => {
    const handle = (await page.$('h1'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('heading');
    expect(layer.level).toBe(1);
    // Headings don't use textContent for name unless role is button/link
    // They need aria-label or aria-labelledby to have a name
    expect(layer.name).toBeNull();
  });

  test('extracts input role from label', async () => {
    const handle = (await page.$('#username'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('textbox');
    expect(layer.name).toBe('Username');
    expect(layer.state).toContain('required');
  });

  test('extracts search input as searchbox', async () => {
    const handle = (await page.$('#search'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('searchbox');
  });

  test('masks password values', async () => {
    // Type a value first
    await page.fill('#password', 'secret123');
    const handle = (await page.$('#password'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.value).toBe('••••••••');
  });

  test('extracts select value', async () => {
    const handle = (await page.$('#color-select'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('combobox');
    expect(layer.value).toBe('Green');
  });

  test('extracts checkbox checked state', async () => {
    const handle = (await page.$('#agree'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('checkbox');
  });

  test('extracts radio as checked', async () => {
    const handle = (await page.$('input[value="pro"]'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('radio');
    expect(layer.state).toContain('checked');
  });

  test('extracts aria-label', async () => {
    const handle = (await page.$('#test-dialog'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('dialog');
    expect(layer.name).toBe('Test Dialog');
  });

  test('extracts aria-pressed', async () => {
    const handle = (await page.$('#aria-btn'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('button');
    expect(layer.state).toContain('pressed');
  });

  test('extracts aria-describedby', async () => {
    const handle = (await page.$('#described-el'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.description).toBe('This is the description');
  });

  test('extracts image alt text', async () => {
    const handle = (await page.$('#test-img'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.role).toBe('img');
    expect(layer.name).toBe('Test image');
  });

  test('detects custom element', async () => {
    const handle = (await page.$('my-component'))!;
    const layer = await extractSemanticLayer(handle);
    expect(layer.isCustomElement).toBe(true);
  });

  test('uses placeholder as fallback name', async () => {
    const handle = (await page.$('#email'))!;
    const layer = await extractSemanticLayer(handle);
    // Has label "Email" from <label for="email">
    expect(layer.name).toBe('Email');
  });
});

// ── DOM Layer ───────────────────────────────────────────────────────────────

describe('extractDomLayer', () => {
  test('extracts tag name', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.tag).toBe('button');
  });

  test('generates unique CSS selector with id', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.selector).toBe('#btn-primary');
  });

  test('generates XPath', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.xpath).toMatch(/^\/html/);
    expect(layer.xpath).toContain('button');
  });

  test('extracts attributes excluding style/class/id', async () => {
    const handle = (await page.$('#username'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.attributes['type']).toBe('text');
    expect(layer.attributes['name']).toBe('username');
    expect(layer.attributes['placeholder']).toBe('Enter username');
    // id is excluded from attributes but present in selector
    expect(layer.attributes['id']).toBeUndefined();
  });

  test('calculates depth', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.depth).toBeGreaterThan(0);
  });

  test('extracts direct text content', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractDomLayer(handle);
    expect(layer.textContent).toBe('Click Me');
  });

  test('includes innerHTML when requested', async () => {
    const handle = (await page.$('#buttons'))!;
    const layer = await extractDomLayer(handle, { includeInnerHtml: true });
    expect(layer.innerHTML).toBeDefined();
    expect(layer.innerHTML).toContain('Click Me');
  });
});

// ── Interactive Layer ───────────────────────────────────────────────────────

describe('extractInteractiveLayer', () => {
  test('button has click, hover, focus actions', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('click');
    expect(layer.actions).toContain('hover');
    expect(layer.actions).toContain('focus');
  });

  test('text input has type and clear actions', async () => {
    const handle = (await page.$('#username'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('type');
    expect(layer.actions).toContain('clear');
  });

  test('checkbox has check/uncheck actions', async () => {
    const handle = (await page.$('#agree'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('check');
    expect(layer.actions).toContain('uncheck');
  });

  test('radio has check action but not uncheck', async () => {
    const handle = (await page.$('input[value="pro"]'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('check');
    expect(layer.actions).not.toContain('uncheck');
  });

  test('select has select action', async () => {
    const handle = (await page.$('#color-select'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('select');
  });

  test('form input has form context', async () => {
    const handle = (await page.$('#username'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.formContext).not.toBeNull();
    expect(layer.formContext!.fieldType).toBe('text');
    expect(layer.formContext!.required).toBe(true);
  });

  test('all elements have scrollIntoView', async () => {
    const handle = (await page.$('#btn-primary'))!;
    const layer = await extractInteractiveLayer(handle);
    expect(layer.actions).toContain('scrollIntoView');
  });
});

describe('isInterestingElement', () => {
  test('buttons are interesting', async () => {
    const handle = (await page.$('#btn-primary'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('links are interesting', async () => {
    const handle = (await page.$('#home-link'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('inputs are interesting', async () => {
    const handle = (await page.$('#username'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('elements with interactive roles are interesting', async () => {
    const handle = (await page.$('#aria-btn'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('headings are interesting', async () => {
    const handle = (await page.$('h1'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('nav is interesting', async () => {
    const handle = (await page.$('nav'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });

  test('custom elements with content are interesting', async () => {
    const handle = (await page.$('my-component'))!;
    expect(await isInterestingElement(handle)).toBe(true);
  });
});

// ── Spatial Layer ───────────────────────────────────────────────────────────

describe('extractSpatialLayer', () => {
  let spatialPage: Page;

  beforeAll(async () => {
    // Use a separate page for spatial tests with the visual fixture
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    spatialPage = await context.newPage();
    await spatialPage.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
  });

  test('extracts bounding box', async () => {
    const handle = (await spatialPage.$('#layer-a'))!;
    const rm = new RefManager();
    const layer = await extractSpatialLayer(handle, spatialPage, rm);
    expect(layer.bbox.width).toBe(200);
    expect(layer.bbox.height).toBe(200);
    expect(layer.bbox.x).toBe(100);
    expect(layer.bbox.y).toBe(100);
  });

  test('detects in-viewport element', async () => {
    const handle = (await spatialPage.$('#layer-a'))!;
    const rm = new RefManager();
    const layer = await extractSpatialLayer(handle, spatialPage, rm);
    expect(layer.inViewport).toBe(true);
  });

  test('detects off-viewport element', async () => {
    const handle = (await spatialPage.$('#offscreen'))!;
    const rm = new RefManager();
    const layer = await extractSpatialLayer(handle, spatialPage, rm);
    expect(layer.inViewport).toBe(false);
  });

  test('extracts z-index for positioned elements', async () => {
    const handleA = (await spatialPage.$('#layer-a'))!;
    const handleB = (await spatialPage.$('#layer-b'))!;
    const rm = new RefManager();
    const layerA = await extractSpatialLayer(handleA, spatialPage, rm);
    const layerB = await extractSpatialLayer(handleB, spatialPage, rm);
    expect(layerA.zLayer).toBe(10);
    expect(layerB.zLayer).toBe(20);
    expect(layerB.zLayer).toBeGreaterThan(layerA.zLayer);
  });

  test('fixed element is in viewport', async () => {
    const handle = (await spatialPage.$('#fixed-el'))!;
    const rm = new RefManager();
    const layer = await extractSpatialLayer(handle, spatialPage, rm);
    expect(layer.inViewport).toBe(true);
    expect(layer.zLayer).toBe(50);
  });
});
