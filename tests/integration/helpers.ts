import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { BrowserController } from '../../src/core';
import path from 'path';

const FIXTURES_DIR = path.join(import.meta.dir, '..', 'fixtures');

/**
 * Shared test helpers for integration tests.
 * Use setupBrowser/teardownBrowser for raw Playwright access (layer tests).
 * Use setupController/teardownController for BrowserController tests.
 */

export async function setupBrowser(): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  return { browser, page };
}

export async function teardownBrowser(browser: Browser) {
  await browser.close();
}

export async function setupController(): Promise<BrowserController> {
  const controller = new BrowserController();
  await controller.launch({ headless: true, stealth: false });
  return controller;
}

export async function teardownController(controller: BrowserController) {
  await controller.close();
}

export function fixtureUrl(name: string): string {
  return `file://${path.join(FIXTURES_DIR, name)}`;
}
