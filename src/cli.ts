#!/usr/bin/env bun
/**
 * CLI interface for browser tools - allows LLMs to use browser as tools
 *
 * Usage:
 *   bun src/cli.ts launch
 *   bun src/cli.ts navigate <url>
 *   bun src/cli.ts snapshot [--interactive] [--viewport]
 *   bun src/cli.ts search <query>
 *   bun src/cli.ts find-clickable [--text <text>] [--href <href>]
 *   bun src/cli.ts act <ref> <action> [value]
 *   bun src/cli.ts wait <type> [--timeout <ms>]
 *   bun src/cli.ts close
 */

import { BrowserController } from './core';
import type { BrowserElement } from './types';

// Persistent state file for browser session
const STATE_FILE = '/tmp/bayer-browser-state.json';

interface BrowserState {
  pid?: number;
  wsEndpoint?: string;
  active: boolean;
}

async function loadState(): Promise<BrowserState> {
  try {
    const file = Bun.file(STATE_FILE);
    if (await file.exists()) {
      return await file.json();
    }
  } catch {
    // ignore
  }
  return { active: false };
}

async function saveState(state: BrowserState): Promise<void> {
  await Bun.write(STATE_FILE, JSON.stringify(state, null, 2));
}

// Global browser instance - reconnects if needed
let browser: BrowserController | null = null;

async function getBrowser(): Promise<BrowserController> {
  const state = await loadState();

  if (!state.active || !state.wsEndpoint) {
    throw new Error('No browser session active. Run: bun src/cli.ts launch');
  }

  if (!browser) {
    browser = new BrowserController();
    await browser.connect(state.wsEndpoint);
  }

  return browser;
}

function formatElement(el: BrowserElement): string {
  const sem = el.layers.semantic;
  const parts: string[] = [`${el.ref}`];

  if (sem?.role) parts.push(`[${sem.role}]`);
  if (sem?.name) parts.push(`"${sem.name.slice(0, 60)}${sem.name.length > 60 ? '...' : ''}"`);
  if (sem?.href) parts.push(`-> ${sem.href.slice(0, 50)}${sem.href.length > 50 ? '...' : ''}`);
  if (sem?.state?.length) {
    const relevantStates = sem.state.filter(s => !['enabled'].includes(s));
    if (relevantStates.length) parts.push(`(${relevantStates.join(', ')})`);
  }

  return parts.join(' ');
}

function formatElements(elements: BrowserElement[]): string {
  return elements.map(formatElement).join('\n');
}

async function main() {
  const [command, ...args] = process.argv.slice(2);

  try {
    switch (command) {
      case 'launch': {
        const headless = args.includes('--headless');
        browser = new BrowserController();
        const wsEndpoint = await browser.launch({ headless });
        await saveState({ active: true, wsEndpoint });
        console.log(JSON.stringify({ success: true, message: 'Browser launched', headless }));
        // Keep process alive
        await new Promise(() => {});
        break;
      }

      case 'navigate': {
        const url = args[0];
        if (!url) {
          console.log(JSON.stringify({ success: false, error: 'URL required' }));
          break;
        }
        const b = await getBrowser();
        await b.navigate(url);
        await b.wait({ for: 'network_idle', timeout: 5000 });
        const snapshot = await b.snapshot({
          layers: ['semantic'],
          budget: { maxElements: 5 }
        });
        console.log(JSON.stringify({
          success: true,
          url: snapshot.context.url,
          title: snapshot.context.title
        }));
        break;
      }

      case 'snapshot': {
        const b = await getBrowser();
        const interactiveOnly = args.includes('--interactive');
        const viewportOnly = args.includes('--viewport');
        const limit = parseInt(args[args.indexOf('--limit') + 1] || '30');

        const snapshot = await b.snapshot({
          layers: ['semantic', 'interactive'],
          filter: {
            interactiveOnly,
            viewportOnly,
          },
          budget: { maxElements: limit }
        });

        console.log(JSON.stringify({
          success: true,
          url: snapshot.context.url,
          title: snapshot.context.title,
          elementCount: snapshot.elements.length,
          elements: snapshot.elements.map(el => ({
            ref: el.ref,
            role: el.layers.semantic?.role,
            name: el.layers.semantic?.name,
            href: el.layers.semantic?.href,
            state: el.layers.semantic?.state?.filter(s => s !== 'enabled'),
            actions: el.layers.interactive?.actions,
          }))
        }, null, 2));
        break;
      }

      case 'search': {
        const query = args.join(' ');
        if (!query) {
          console.log(JSON.stringify({ success: false, error: 'Search query required' }));
          break;
        }
        const b = await getBrowser();
        const result = await b.search(query);
        console.log(JSON.stringify(result));
        break;
      }

      case 'find-clickable':
      case 'find': {
        const b = await getBrowser();
        const textIdx = args.indexOf('--text');
        const hrefIdx = args.indexOf('--href');
        const limitIdx = args.indexOf('--limit');

        const options: { text?: string; href?: string; limit?: number } = {};
        if (textIdx !== -1) options.text = args[textIdx + 1];
        if (hrefIdx !== -1) options.href = args[hrefIdx + 1];
        options.limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1]) : 10;

        const elements = await b.findClickable(options);

        console.log(JSON.stringify({
          success: true,
          count: elements.length,
          elements: elements.map(el => ({
            ref: el.ref,
            role: el.layers.semantic?.role,
            name: el.layers.semantic?.name,
            href: el.layers.semantic?.href,
          }))
        }, null, 2));
        break;
      }

      case 'act': {
        const ref = args[0];
        const action = args[1];
        const value = args[2];

        if (!ref || !action) {
          console.log(JSON.stringify({ success: false, error: 'Usage: act <ref> <action> [value]' }));
          break;
        }

        const b = await getBrowser();
        const result = await b.act({
          ref: ref as `@e${number}`,
          action: action as any,
          value
        });
        console.log(JSON.stringify(result));
        break;
      }

      case 'wait': {
        const waitType = args[0] as 'network_idle' | 'timeout' | 'selector';
        const timeoutIdx = args.indexOf('--timeout');
        const timeout = timeoutIdx !== -1 ? parseInt(args[timeoutIdx + 1]) : 3000;
        const selector = args[1] && !args[1].startsWith('--') ? args[1] : undefined;

        const b = await getBrowser();
        await b.wait({
          for: waitType || 'network_idle',
          timeout,
          selector
        });
        console.log(JSON.stringify({ success: true, waited: waitType || 'network_idle' }));
        break;
      }

      case 'screenshot': {
        const b = await getBrowser();
        const result = await b.screenshot({ region: 'viewport', format: 'png' });
        // Save to temp file and return path
        const path = `/tmp/bayer-screenshot-${Date.now()}.png`;
        await Bun.write(path, result);
        console.log(JSON.stringify({ success: true, path }));
        break;
      }

      case 'close': {
        try {
          const b = await getBrowser();
          await b.close();
        } catch {
          // ignore if already closed
        }
        await saveState({ active: false });
        console.log(JSON.stringify({ success: true, message: 'Browser closed' }));
        break;
      }

      default:
        console.log(JSON.stringify({
          success: false,
          error: 'Unknown command',
          commands: [
            'launch [--headless]',
            'navigate <url>',
            'snapshot [--interactive] [--viewport] [--limit N]',
            'search <query>',
            'find-clickable [--text <text>] [--href <href>] [--limit N]',
            'act <ref> <action> [value]',
            'wait <network_idle|timeout|selector> [--timeout ms]',
            'screenshot',
            'close'
          ]
        }));
    }
  } catch (error) {
    console.log(JSON.stringify({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    }));
  }
}

main();
