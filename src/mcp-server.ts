#!/usr/bin/env bun
/**
 * Browser Tools MCP Server
 *
 * Exposes browser automation as MCP tools for Claude Code.
 * Also runs a WebSocket server on port 7332 for real-time event streaming.
 *
 * Install: claude mcp add browser-tools bun /path/to/bayer/src/mcp-server.ts
 *
 * Events stream: websocat ws://localhost:7332
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { BrowserController } from './core';
import type { BrowserElement } from './types';

const WS_PORT = 7332;

// Browser instance
const browser = new BrowserController();
let launched = false;

// WebSocket clients for event streaming
const wsClients = new Set<any>();

// Event emitter
function emitEvent(event: {
  type: string;
  timestamp: number;
  data: any;
}) {
  const message = JSON.stringify(event);
  for (const client of wsClients) {
    try {
      client.send(message);
    } catch {
      wsClients.delete(client);
    }
  }
}

// Start WebSocket server for event streaming (optional — don't crash if port is busy)
let wsServer: ReturnType<typeof Bun.serve> | null = null;
try {
  wsServer = Bun.serve({
    port: WS_PORT,
    fetch(req, server) {
      if (server.upgrade(req)) {
        return;
      }
      return new Response("WebSocket server for browser events. Connect with: websocat ws://localhost:" + WS_PORT, { status: 200 });
    },
    websocket: {
      open(ws) {
        wsClients.add(ws);
        ws.send(JSON.stringify({
          type: "connected",
          timestamp: Date.now(),
          data: { message: "Connected to browser event stream", launched }
        }));
      },
      message(ws, message) {
        // Clients can send ping
        if (message === "ping") {
          ws.send(JSON.stringify({ type: "pong", timestamp: Date.now(), data: {} }));
        }
      },
      close(ws) {
        wsClients.delete(ws);
      },
    },
  });
  console.error(`Browser event stream available at ws://localhost:${WS_PORT}`);
} catch (e) {
  console.error(`WebSocket event stream unavailable (port ${WS_PORT} in use) — MCP tools still work`);
}

// Format element for output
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

// Create MCP server
const server = new Server(
  {
    name: "browser-tools",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "browser_launch",
        description: "Launch a browser instance with stealth mode enabled (evades bot detection). Must be called before other browser tools.",
        inputSchema: {
          type: "object",
          properties: {
            headless: {
              type: "boolean",
              description: "Run browser without visible window (default: false)",
              default: false,
            },
            stealth: {
              type: "boolean",
              description: "Enable stealth mode to evade bot detection (default: true)",
              default: true,
            },
          },
        },
      },
      {
        name: "browser_navigate",
        description: "Navigate to a URL",
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The URL to navigate to",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "browser_snapshot",
        description: "Get a snapshot of interactive elements on the page. Returns element refs that can be used with browser_act.",
        inputSchema: {
          type: "object",
          properties: {
            interactive: {
              type: "boolean",
              description: "Only return interactive elements (default: true)",
              default: true,
            },
            limit: {
              type: "number",
              description: "Maximum number of elements to return (default: 50)",
              default: 50,
            },
          },
        },
      },
      {
        name: "browser_find",
        description: "Find clickable elements by text content or href pattern",
        inputSchema: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "Text to search for in element names/labels",
            },
            href: {
              type: "string",
              description: "URL pattern to match in href attributes",
            },
            limit: {
              type: "number",
              description: "Maximum results (default: 10)",
              default: 10,
            },
          },
        },
      },
      {
        name: "browser_act",
        description: "Perform an action on an element. Use refs from browser_snapshot or browser_find.",
        inputSchema: {
          type: "object",
          properties: {
            ref: {
              type: "string",
              description: "Element reference (e.g., @e1, @e42)",
            },
            action: {
              type: "string",
              enum: ["click", "type", "hover", "focus", "clear", "check", "uncheck", "select"],
              description: "Action to perform",
            },
            value: {
              type: "string",
              description: "Value for type/select actions",
            },
          },
          required: ["ref", "action"],
        },
      },
      {
        name: "browser_search",
        description: "Find a search box on the page, type a query, and submit. Convenience method for search workflows.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query to enter",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "browser_wait",
        description: "Wait for a condition before proceeding",
        inputSchema: {
          type: "object",
          properties: {
            for: {
              type: "string",
              enum: ["network_idle", "timeout", "selector"],
              description: "What to wait for",
              default: "network_idle",
            },
            timeout: {
              type: "number",
              description: "Timeout in milliseconds (default: 3000)",
              default: 3000,
            },
            selector: {
              type: "string",
              description: "CSS selector (required if for='selector')",
            },
          },
        },
      },
      {
        name: "browser_screenshot",
        description: "Take a screenshot of the current page. Returns the file path.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "browser_close",
        description: "Close the browser instance",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "browser_launch": {
        if (launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: true, message: "Browser already launched" }) }] };
        }
        const headless = (args?.headless as boolean) ?? false;
        const stealth = (args?.stealth as boolean) ?? true;
        await browser.launch({ headless, stealth });
        launched = true;

        emitEvent({
          type: "browser_launched",
          timestamp: Date.now(),
          data: { headless, stealth }
        });

        return { content: [{ type: "text", text: JSON.stringify({ success: true, message: "Browser launched", headless, stealth }) }] };
      }

      case "browser_navigate": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched. Call browser_launch first." }) }] };
        }
        const url = args?.url as string;

        emitEvent({
          type: "navigation_started",
          timestamp: Date.now(),
          data: { url }
        });

        await browser.navigate(url);
        await browser.wait({ for: 'network_idle', timeout: 5000 });

        const snapshot = await browser.snapshot({ budget: { maxElements: 1 } });

        emitEvent({
          type: "navigation_complete",
          timestamp: Date.now(),
          data: { url: snapshot.context.url, title: snapshot.context.title }
        });

        return { content: [{ type: "text", text: JSON.stringify({
          success: true,
          url: snapshot.context.url,
          title: snapshot.context.title
        }) }] };
      }

      case "browser_snapshot": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const interactive = (args?.interactive as boolean) ?? true;
        const limit = (args?.limit as number) ?? 50;

        const snapshot = await browser.snapshot({
          layers: ['semantic', 'interactive'],
          filter: { interactiveOnly: interactive, viewportOnly: true },
          budget: { maxElements: limit },
        });

        const result = {
          success: true,
          url: snapshot.context.url,
          title: snapshot.context.title,
          count: snapshot.elements.length,
          elements: snapshot.elements.map(formatElement),
          hasMore: snapshot.pagination?.hasMore,
        };

        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }

      case "browser_find": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const text = args?.text as string | undefined;
        const href = args?.href as string | undefined;
        const limit = (args?.limit as number) ?? 10;

        const elements = await browser.findClickable({ text, href, limit });

        return { content: [{ type: "text", text: JSON.stringify({
          success: true,
          count: elements.length,
          elements: elements.map(formatElement),
        }, null, 2) }] };
      }

      case "browser_act": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const ref = args?.ref as string;
        const action = args?.action as string;
        const value = args?.value as string | undefined;

        emitEvent({
          type: "action_started",
          timestamp: Date.now(),
          data: { ref, action, value }
        });

        const result = await browser.act({
          ref: ref as `@e${number}`,
          action: action as any,
          value,
        });

        emitEvent({
          type: "action_complete",
          timestamp: Date.now(),
          data: { ref, action, result }
        });

        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      }

      case "browser_search": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const query = args?.query as string;

        emitEvent({
          type: "search_started",
          timestamp: Date.now(),
          data: { query }
        });

        const result = await browser.search(query);

        emitEvent({
          type: "search_complete",
          timestamp: Date.now(),
          data: { query, result }
        });

        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      }

      case "browser_wait": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const waitFor = (args?.for as string) || 'network_idle';
        const timeout = (args?.timeout as number) ?? 3000;
        const selector = args?.selector as string | undefined;

        const success = await browser.wait({
          for: waitFor as any,
          timeout,
          selector,
        });

        return { content: [{ type: "text", text: JSON.stringify({ success }) }] };
      }

      case "browser_screenshot": {
        if (!launched) {
          return { content: [{ type: "text", text: JSON.stringify({ success: false, error: "Browser not launched" }) }] };
        }
        const buffer = await browser.screenshot({ region: 'viewport', format: 'png' });
        const filePath = `/tmp/browser-screenshot-${Date.now()}.png`;
        await Bun.write(filePath, buffer);

        emitEvent({
          type: "screenshot_taken",
          timestamp: Date.now(),
          data: { path: filePath }
        });

        return { content: [{ type: "text", text: JSON.stringify({ success: true, path: filePath }) }] };
      }

      case "browser_close": {
        if (launched) {
          await browser.close();
          launched = false;

          emitEvent({
            type: "browser_closed",
            timestamp: Date.now(),
            data: {}
          });
        }
        return { content: [{ type: "text", text: JSON.stringify({ success: true, message: "Browser closed" }) }] };
      }

      default:
        return { content: [{ type: "text", text: JSON.stringify({ success: false, error: `Unknown tool: ${name}` }) }] };
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    emitEvent({
      type: "error",
      timestamp: Date.now(),
      data: { tool: name, error: errorMessage }
    });

    return { content: [{ type: "text", text: JSON.stringify({ success: false, error: errorMessage }) }] };
  }
});

// Start MCP server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Browser Tools MCP Server running");
}

main().catch(console.error);
