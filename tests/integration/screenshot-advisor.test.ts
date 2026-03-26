import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import type { Browser, Page } from 'playwright';
import { setupBrowser, teardownBrowser, fixtureUrl } from './helpers';
import { ScreenshotAdvisor } from '../../src/core/ScreenshotAdvisor';

let browser: Browser;
let page: Page;

beforeAll(async () => {
  ({ browser, page } = await setupBrowser());
});

afterAll(async () => {
  await teardownBrowser(browser);
});

describe('ScreenshotAdvisor.analyzePage', () => {
  test('detects canvas content', async () => {
    await page.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    expect(analysis.contentTypes.hasCanvas).toBe(true);
    expect(analysis.suggestions.some(s => s.reason === 'canvas_content')).toBe(true);
  });

  test('detects complex SVG', async () => {
    await page.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    expect(analysis.contentTypes.hasSvg).toBe(true);
    expect(analysis.suggestions.some(s => s.reason === 'complex_svg')).toBe(true);
  });

  test('detects video elements', async () => {
    await page.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    expect(analysis.contentTypes.hasVideo).toBe(true);
  });

  test('detects CAPTCHA indicators', async () => {
    await page.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    expect(analysis.contentTypes.hasCaptcha).toBe(true);
    expect(analysis.suggestions.some(s => s.reason === 'captcha_detected')).toBe(true);
  });

  test('shouldScreenshot is true when high-priority content exists', async () => {
    await page.goto(fixtureUrl('visual.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    // visual.html has canvas + CAPTCHA → high priority
    expect(analysis.shouldScreenshot).toBe(true);
  });

  test('shouldScreenshot is false on plain text page', async () => {
    await page.goto(fixtureUrl('basic.html'), { waitUntil: 'domcontentloaded' });
    const advisor = new ScreenshotAdvisor();
    const analysis = await advisor.analyzePage(page);
    expect(analysis.shouldScreenshot).toBe(false);
  });
});
