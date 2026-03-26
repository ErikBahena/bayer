#!/usr/bin/env bun
/**
 * Browser Tools Server - JSON-RPC style interface for LLMs
 *
 * Run: bun src/server.ts
 * Then send JSON commands via stdin, receive JSON responses via stdout
 *
 * Commands:
 *   {"cmd": "launch", "headless": false}
 *   {"cmd": "navigate", "url": "https://youtube.com"}
 *   {"cmd": "snapshot", "interactive": true, "limit": 30}
 *   {"cmd": "search", "query": "hello world"}
 *   {"cmd": "find", "text": "video", "href": "/watch"}
 *   {"cmd": "act", "ref": "@e1", "action": "click"}
 *   {"cmd": "wait", "for": "network_idle", "timeout": 3000}
 *   {"cmd": "screenshot"}
 *   {"cmd": "close"}
 */

import { BrowserController } from './core';
import type { BrowserElement } from './types';
import * as readline from 'readline';

const browser = new BrowserController();
let launched = false;

interface Command {
  cmd: string;
  [key: string]: any;
}

function formatElement(el: BrowserElement) {
  return {
    ref: el.ref,
    role: el.layers.semantic?.role,
    name: el.layers.semantic?.name,
    href: el.layers.semantic?.href,
    state: el.layers.semantic?.state?.filter(s => s !== 'enabled'),
    actions: el.layers.interactive?.actions,
  };
}

async function handleCommand(command: Command): Promise<any> {
  try {
    switch (command.cmd) {
      case 'launch': {
        if (launched) {
          return { success: true, message: 'Browser already launched' };
        }
        await browser.launch({ headless: command.headless ?? false });
        launched = true;
        return { success: true, message: 'Browser launched' };
      }

      case 'navigate': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const context = await browser.navigate(command.url);
        await browser.wait({ for: 'network_idle', timeout: 5000 });
        return {
          success: true,
          url: context.url,
          title: (await browser.snapshot({ budget: { maxElements: 1 } })).context.title
        };
      }

      case 'snapshot': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const snapshot = await browser.snapshot({
          layers: ['semantic', 'interactive'],
          filter: {
            interactiveOnly: command.interactive ?? false,
            viewportOnly: command.viewport ?? true,
          },
          budget: { maxElements: command.limit ?? 30 }
        });

        return {
          success: true,
          url: snapshot.context.url,
          title: snapshot.context.title,
          count: snapshot.elements.length,
          elements: snapshot.elements.map(formatElement),
          hasMore: snapshot.pagination?.hasMore,
        };
      }

      case 'search': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        return await browser.search(command.query);
      }

      case 'find': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const elements = await browser.findClickable({
          text: command.text,
          href: command.href,
          limit: command.limit ?? 10,
        });
        return {
          success: true,
          count: elements.length,
          elements: elements.map(formatElement),
        };
      }

      case 'act': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const result = await browser.act({
          ref: command.ref,
          action: command.action,
          value: command.value,
        });
        return result;
      }

      case 'wait': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const success = await browser.wait({
          for: command.for || 'network_idle',
          timeout: command.timeout ?? 3000,
          selector: command.selector,
        });
        return { success };
      }

      case 'screenshot': {
        if (!launched) return { success: false, error: 'Browser not launched' };
        const buffer = await browser.screenshot({ region: 'viewport', format: 'png' });
        const path = `/tmp/browser-screenshot-${Date.now()}.png`;
        await Bun.write(path, buffer);
        return { success: true, path };
      }

      case 'close': {
        if (launched) {
          await browser.close();
          launched = false;
        }
        return { success: true, message: 'Browser closed' };
      }

      default:
        return {
          success: false,
          error: `Unknown command: ${command.cmd}`,
          available: ['launch', 'navigate', 'snapshot', 'search', 'find', 'act', 'wait', 'screenshot', 'close']
        };
    }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

// Read commands from stdin, write responses to stdout
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

console.error('Browser Tools Server started. Send JSON commands via stdin.');

rl.on('line', async (line) => {
  try {
    const command = JSON.parse(line.trim()) as Command;
    const result = await handleCommand(command);
    console.log(JSON.stringify(result));
  } catch (err) {
    console.log(JSON.stringify({
      success: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`
    }));
  }
});

rl.on('close', async () => {
  if (launched) {
    await browser.close();
  }
  process.exit(0);
});
