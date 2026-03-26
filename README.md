
<pre>
    ____
   / __ )____ ___  _____  _____
  / __  / __ `/ / / / _ \/ ___/
 / /_/ / /_/ / /_/ /  __/ /
/_____/\__,_/\__, /\___/_/
            /____/
</pre>

<p align="center">
  <strong>AI browser layer for LLMs.</strong><br>
  <sub>Give any model a browser it can actually use.</sub>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#mcp">MCP Server</a> ·
  <a href="#api">API</a> ·
  <a href="#architecture">Architecture</a>
</p>

---

## What is this

Bayer is a Playwright-based browser automation layer designed for LLMs. Instead of raw DOM dumps or pixel screenshots, it gives models a structured, semantic understanding of web pages — and tools to interact with them.

```
LLM  →  Bayer  →  Browser
         ↓
    structured snapshots
    element refs (@e1, @e2...)
    click / type / search
    change tracking
    stealth mode
```

## Install

```bash
bun install
```

## Quick Start

```ts
import { BrowserController } from './src/core';

const browser = new BrowserController();
await browser.launch({ headless: false, stealth: true });

await browser.navigate('https://example.com');

// Get structured page snapshot
const snap = await browser.snapshot({
  layers: ['semantic', 'interactive'],
  filter: { interactiveOnly: true },
  budget: { maxElements: 20 },
});

// Act on elements by ref
await browser.act({ ref: '@e3', action: 'click' });
await browser.act({ ref: '@e7', action: 'type', value: 'hello' });

await browser.close();
```

## MCP

Plug directly into Claude Code as a tool provider:

```bash
claude mcp add browser-tools bun src/mcp-server.ts
```

Tools exposed: `browser_launch` · `browser_navigate` · `browser_snapshot` · `browser_find` · `browser_act` · `browser_search` · `browser_wait` · `browser_screenshot` · `browser_close`

## HTTP

REST API for any LLM client:

```bash
bun src/http-server.ts    # port 7331
```

```
POST /launch     POST /navigate    GET /snapshot
POST /act        POST /search      GET /find
POST /wait       GET /screenshot   POST /close
```

## API

### Snapshots

Every element gets a stable ref (`@e1`, `@e2`, ...) and up to four layers of information:

| Layer | What it gives you |
|-------|-------------------|
| **semantic** | Role, accessible name, state (disabled, checked, expanded...), value |
| **spatial** | Bounding box, viewport visibility, z-index, occlusion |
| **dom** | CSS selector, XPath, attributes, depth, text content |
| **interactive** | Available actions, event handlers, form context, validation |

### Actions

```ts
await browser.act({ ref, action: 'click' });
await browser.act({ ref, action: 'type', value: 'query' });
await browser.act({ ref, action: 'select', value: 'option' });
await browser.act({ ref, action: 'check' });
```

Every action returns change significance (`none` / `minor` / `major`) so the model knows when to re-snapshot.

### Higher-level tools

```ts
await browser.search('query');              // find search box, type, submit
await browser.findClickable({ text: '...' }); // find by visible text
await browser.dismissAllPopups();           // multi-strategy popup dismissal
await browser.pageDigest();                 // one-call page understanding
await browser.evaluateJS('return ...');     // arbitrary JS
```

## Architecture

```
src/
├── core/
│   ├── BrowserController.ts   # orchestrator — launch, navigate, snapshot, act
│   ├── RefManager.ts          # element ref lifecycle (@e1, @e2...)
│   ├── DiffTracker.ts         # change detection between snapshots
│   └── ScreenshotAdvisor.ts   # intelligent screenshot suggestions
├── layers/
│   ├── semantic.ts            # ARIA roles, names, states
│   ├── spatial.ts             # bounding boxes, z-index, relations
│   ├── dom.ts                 # selectors, XPath, attributes
│   └── interactive.ts         # actions, handlers, form context
├── mcp-server.ts              # MCP tool provider for Claude Code
└── http-server.ts             # REST API
```

### Design principles

- **Click through overlays, don't clear them.** `forceClick` uses JS dispatch to bypass visual obstruction.
- **Stealth by default.** Spoofs `navigator.webdriver`, plugins, mimeTypes. No bot detection flags.
- **Structured over visual.** Screenshots are a fallback. Semantic snapshots are the primary interface.
- **Budget-aware.** Token estimation and pagination prevent context window blowouts.

## Tests

```bash
bun test                    # all (135 tests)
bun test tests/unit/        # pure logic — fast
bun test tests/integration/ # real browser — thorough
```

## License

MIT
