#!/usr/bin/env bun
/**
 * Browser Tools HTTP Server - REST API for LLMs to control browser
 *
 * Run: bun src/http-server.ts
 * Port: 7331 (default) or BROWSER_PORT env var
 *
 * Endpoints:
 *   POST /launch          - Launch browser
 *   POST /navigate        - Navigate to URL
 *   GET  /snapshot        - Get page snapshot
 *   POST /search          - Search using search box
 *   GET  /find            - Find clickable elements
 *   POST /act             - Perform action on element
 *   POST /wait            - Wait for condition
 *   GET  /screenshot      - Take screenshot
 *   POST /close           - Close browser
 */

import { BrowserController } from './core';
import type { BrowserElement } from './types';

const browser = new BrowserController();
let launched = false;

const PORT = parseInt(process.env.BROWSER_PORT || '7331');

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

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;

    // CORS headers for flexibility
    const headers = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    };

    try {
      // Handle CORS preflight
      if (req.method === 'OPTIONS') {
        return new Response(null, {
          headers: {
            ...headers,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          },
        });
      }

      let body: any = {};
      if (req.method === 'POST' && req.headers.get('content-type')?.includes('application/json')) {
        body = await req.json();
      }

      // Parse query params for GET requests
      const params = Object.fromEntries(url.searchParams);

      switch (path) {
        case '/launch': {
          if (launched) {
            return Response.json({ success: true, message: 'Browser already launched' }, { headers });
          }
          const headless = body.headless ?? false;
          await browser.launch({ headless });
          launched = true;
          return Response.json({ success: true, message: 'Browser launched', headless }, { headers });
        }

        case '/navigate': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched. Call /launch first.' }, { headers, status: 400 });
          }
          const targetUrl = body.url || params.url;
          if (!targetUrl) {
            return Response.json({ success: false, error: 'URL required' }, { headers, status: 400 });
          }
          await browser.navigate(targetUrl);
          await browser.wait({ for: 'network_idle', timeout: 5000 });
          const snapshot = await browser.snapshot({ budget: { maxElements: 1 } });
          return Response.json({
            success: true,
            url: snapshot.context.url,
            title: snapshot.context.title,
          }, { headers });
        }

        case '/snapshot': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const interactive = params.interactive === 'true' || body.interactive;
          const viewport = params.viewport !== 'false' && body.viewport !== false;
          const limit = parseInt(params.limit || body.limit || '30');

          const snapshot = await browser.snapshot({
            layers: ['semantic', 'interactive'],
            filter: { interactiveOnly: interactive, viewportOnly: viewport },
            budget: { maxElements: limit },
          });

          return Response.json({
            success: true,
            url: snapshot.context.url,
            title: snapshot.context.title,
            count: snapshot.elements.length,
            elements: snapshot.elements.map(formatElement),
            hasMore: snapshot.pagination?.hasMore,
          }, { headers });
        }

        case '/search': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const query = body.query || params.query;
          if (!query) {
            return Response.json({ success: false, error: 'Query required' }, { headers, status: 400 });
          }
          const result = await browser.search(query);
          return Response.json(result, { headers });
        }

        case '/find': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const text = params.text || body.text;
          const href = params.href || body.href;
          const limit = parseInt(params.limit || body.limit || '10');

          const elements = await browser.findClickable({ text, href, limit });
          return Response.json({
            success: true,
            count: elements.length,
            elements: elements.map(formatElement),
          }, { headers });
        }

        case '/act': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const ref = body.ref || params.ref;
          const action = body.action || params.action;
          if (!ref || !action) {
            return Response.json({ success: false, error: 'ref and action required' }, { headers, status: 400 });
          }
          const result = await browser.act({
            ref: ref as `@e${number}`,
            action: action,
            value: body.value || params.value,
          });
          return Response.json(result, { headers });
        }

        case '/wait': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const waitFor = body.for || params.for || 'network_idle';
          const timeout = parseInt(body.timeout || params.timeout || '3000');

          const success = await browser.wait({ for: waitFor, timeout });
          return Response.json({ success }, { headers });
        }

        case '/screenshot': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const buffer = await browser.screenshot({ region: 'viewport', format: 'jpeg', quality: 60 });
          const filePath = `/tmp/browser-screenshot-${Date.now()}.jpg`;
          await Bun.write(filePath, buffer);
          // Resize to max 800px width using sips (macOS built-in)
          await Bun.$`sips -Z 800 ${filePath} 2>/dev/null`.quiet();
          return Response.json({ success: true, path: filePath }, { headers });
        }

        case '/click_text': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const text = body.text || params.text;
          if (!text) {
            return Response.json({ success: false, error: 'text required' }, { headers, status: 400 });
          }
          const result = await browser.clickByText(text, { exact: body.exact ?? false });
          return Response.json({ ...result, clicked: result.success ? text : undefined }, { headers });
        }

        case '/click_label': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const label = body.label || params.label;
          if (!label) {
            return Response.json({ success: false, error: 'label required' }, { headers, status: 400 });
          }
          const result = await browser.clickByLabel(label);
          return Response.json({ ...result, clicked: result.success ? label : undefined }, { headers });
        }

        case '/element_at_point': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const x = parseFloat(body.x || params.x);
          const y = parseFloat(body.y || params.y);
          if (isNaN(x) || isNaN(y)) {
            return Response.json({ success: false, error: 'x and y coordinates required' }, { headers, status: 400 });
          }
          const element = await browser.elementAtPoint(x, y);
          return Response.json({ success: true, element: element ? formatElement(element) : null }, { headers });
        }

        case '/visual_layers': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const layers = await browser.getVisualLayers();
          return Response.json({ success: true, ...layers }, { headers });
        }

        case '/press_key': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const key = body.key || params.key;
          if (!key) {
            return Response.json({ success: false, error: 'key required (e.g., Escape, Enter, Tab)' }, { headers, status: 400 });
          }
          const result = await browser.pressKey(key);
          return Response.json(result, { headers });
        }

        case '/click_at': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const clickX = parseFloat(body.x || params.x);
          const clickY = parseFloat(body.y || params.y);
          if (isNaN(clickX) || isNaN(clickY)) {
            return Response.json({ success: false, error: 'x and y coordinates required' }, { headers, status: 400 });
          }
          const result = await browser.clickAtPoint(clickX, clickY);
          return Response.json(result, { headers });
        }

        case '/scroll': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const direction = body.direction || params.direction || 'down';
          const amount = parseInt(body.amount || params.amount || '300');
          const selector = body.selector || params.selector;
          const result = await browser.scroll({ direction, amount, selector });
          return Response.json(result, { headers });
        }

        case '/visible_text': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const result = await browser.getVisibleText();
          return Response.json({ success: true, ...result }, { headers });
        }

        case '/select_option': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const optionLabel = body.label || params.label;
          if (!optionLabel) {
            return Response.json({ success: false, error: 'label required' }, { headers, status: 400 });
          }
          const result = await browser.selectOption(optionLabel);
          return Response.json(result, { headers });
        }

        case '/force_click': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          // Support click by: coordinates (x,y), text, or selector
          const fcX = parseFloat(body.x || params.x);
          const fcY = parseFloat(body.y || params.y);
          const fcText = body.text || params.text;
          const fcSelector = body.selector || params.selector;

          let fcResult;
          if (!isNaN(fcX) && !isNaN(fcY)) {
            fcResult = await browser.forceClick({ x: fcX, y: fcY });
          } else if (fcText) {
            fcResult = await browser.forceClick({ text: fcText });
          } else if (fcSelector) {
            fcResult = await browser.forceClick({ selector: fcSelector });
          } else {
            return Response.json({ success: false, error: 'Provide x,y coordinates, text, or selector' }, { headers, status: 400 });
          }
          return Response.json(fcResult, { headers });
        }

        case '/scrollable_containers': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const containers = await browser.findScrollableContainers();
          return Response.json({ success: true, ...containers }, { headers });
        }

        case '/scroll_within': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const swSelector = body.selector || params.selector;
          const swX = parseFloat(body.x || params.x);
          const swY = parseFloat(body.y || params.y);
          const swDirection = body.direction || params.direction || 'down';
          const swAmount = parseInt(body.amount || params.amount || '200');

          const swResult = await browser.scrollWithin({
            selector: swSelector,
            x: isNaN(swX) ? undefined : swX,
            y: isNaN(swY) ? undefined : swY,
            direction: swDirection,
            amount: swAmount,
          });
          return Response.json(swResult, { headers });
        }

        case '/evaluate_js': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const jsCode = body.code || params.code;
          if (!jsCode) {
            return Response.json({ success: false, error: 'code required' }, { headers, status: 400 });
          }
          const jsResult = await browser.evaluateJS(jsCode);
          return Response.json(jsResult, { headers });
        }

        case '/overlays': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const overlaysResult = await browser.getOverlays();
          return Response.json({ success: true, ...overlaysResult }, { headers });
        }

        case '/dismiss_overlay': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const dismissSelector = body.selector || params.selector;
          const dismissResult = await browser.dismissOverlay(dismissSelector ? { selector: dismissSelector } : undefined);
          return Response.json(dismissResult, { headers });
        }

        case '/double_click': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const dcX = parseFloat(body.x || params.x);
          const dcY = parseFloat(body.y || params.y);
          const dcSelector = body.selector || params.selector;
          const dcText = body.text || params.text;

          let dcResult;
          if (!isNaN(dcX) && !isNaN(dcY)) {
            dcResult = await browser.doubleClick({ x: dcX, y: dcY });
          } else if (dcSelector) {
            dcResult = await browser.doubleClick({ selector: dcSelector });
          } else if (dcText) {
            dcResult = await browser.doubleClick({ text: dcText });
          } else {
            return Response.json({ success: false, error: 'Provide x,y coordinates, selector, or text' }, { headers, status: 400 });
          }
          return Response.json(dcResult, { headers });
        }

        case '/right_click': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const rcX = parseFloat(body.x || params.x);
          const rcY = parseFloat(body.y || params.y);
          const rcSelector = body.selector || params.selector;
          const rcText = body.text || params.text;

          let rcResult;
          if (!isNaN(rcX) && !isNaN(rcY)) {
            rcResult = await browser.rightClick({ x: rcX, y: rcY });
          } else if (rcSelector) {
            rcResult = await browser.rightClick({ selector: rcSelector });
          } else if (rcText) {
            rcResult = await browser.rightClick({ text: rcText });
          } else {
            return Response.json({ success: false, error: 'Provide x,y coordinates, selector, or text' }, { headers, status: 400 });
          }
          return Response.json(rcResult, { headers });
        }

        case '/drag': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const fromX = parseFloat(body.fromX || params.fromX);
          const fromY = parseFloat(body.fromY || params.fromY);
          const toX = parseFloat(body.toX || params.toX);
          const toY = parseFloat(body.toY || params.toY);

          if (isNaN(fromX) || isNaN(fromY) || isNaN(toX) || isNaN(toY)) {
            return Response.json({ success: false, error: 'fromX, fromY, toX, toY required' }, { headers, status: 400 });
          }
          const dragResult = await browser.drag({ fromX, fromY, toX, toY });
          return Response.json(dragResult, { headers });
        }

        case '/tab_navigate': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const tabTimes = parseInt(body.times || params.times || '20');
          const untilText = body.untilText || params.untilText;
          const thenPress = body.thenPress || params.thenPress;

          const tabResult = await browser.tabNavigate({ times: tabTimes, untilText, thenPress });
          return Response.json(tabResult, { headers });
        }

        case '/remove_element': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const removeSelector = body.selector || params.selector;
          if (!removeSelector) {
            return Response.json({ success: false, error: 'selector required' }, { headers, status: 400 });
          }
          const removeResult = await browser.removeElement(removeSelector);
          return Response.json(removeResult, { headers });
        }

        case '/hover': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const hoverX = parseFloat(body.x || params.x);
          const hoverY = parseFloat(body.y || params.y);
          const hoverSelector = body.selector || params.selector;
          const hoverText = body.text || params.text;

          let hoverResult;
          if (!isNaN(hoverX) && !isNaN(hoverY)) {
            hoverResult = await browser.hover({ x: hoverX, y: hoverY });
          } else if (hoverSelector) {
            hoverResult = await browser.hover({ selector: hoverSelector });
          } else if (hoverText) {
            hoverResult = await browser.hover({ text: hoverText });
          } else {
            return Response.json({ success: false, error: 'Provide x,y coordinates, selector, or text' }, { headers, status: 400 });
          }
          return Response.json(hoverResult, { headers });
        }

        case '/type': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const typeText = body.text || params.text;
          if (!typeText) {
            return Response.json({ success: false, error: 'text required' }, { headers, status: 400 });
          }
          const typeResult = await browser.typeIntoFocused(typeText);
          return Response.json(typeResult, { headers });
        }

        case '/dismiss_popups': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const dismissResult = await browser.dismissAllPopups();
          return Response.json(dismissResult, { headers });
        }


        case '/modal': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const modalAction = body.action || params.action || 'findOptions';
          const modalResult = await browser.interactWithModal({
            action: modalAction,
            scrollDirection: body.scrollDirection || params.scrollDirection,
            scrollAmount: parseInt(body.scrollAmount || params.scrollAmount || '200'),
            selectText: body.selectText || params.selectText,
          });
          return Response.json(modalResult, { headers });
        }

        // ============================================================================
        // HIGH-LEVEL AI TOOLS
        // ============================================================================

        case '/digest': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const digest = await browser.pageDigest();
          return Response.json({ success: true, ...digest }, { headers });
        }

        case '/smart': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const intent = body.intent || params.intent;
          if (!intent) {
            return Response.json({ success: false, error: 'intent required (e.g., "submit the form", "select Option B")' }, { headers, status: 400 });
          }
          const smartResult = await browser.smartInteract(intent);
          return Response.json(smartResult, { headers });
        }

        case '/find_semantic': {
          if (!launched) {
            return Response.json({ success: false, error: 'Browser not launched' }, { headers, status: 400 });
          }
          const description = body.description || params.description;
          if (!description) {
            return Response.json({ success: false, error: 'description required (e.g., "the correct option", "submit button")' }, { headers, status: 400 });
          }
          const semanticResult = await browser.findSemantic({
            description,
            type: body.type || params.type,
            limit: parseInt(body.limit || params.limit || '5'),
          });
          return Response.json({ success: true, ...semanticResult }, { headers });
        }

        case '/close': {
          if (launched) {
            await browser.close();
            launched = false;
          }
          return Response.json({ success: true, message: 'Browser closed' }, { headers });
        }

        case '/status': {
          return Response.json({ launched, port: PORT }, { headers });
        }

        default:
          return Response.json({
            success: false,
            error: `Unknown endpoint: ${path}`,
            endpoints: {
              'POST /launch': 'Launch browser (optional: headless)',
              'POST /navigate': 'Navigate to URL (required: url)',
              'GET /snapshot': 'Get page elements (optional: interactive, viewport, limit)',
              'POST /search': 'Search using search box (required: query)',
              'GET /find': 'Find clickable elements (optional: text, href, limit)',
              'POST /act': 'Perform action (required: ref, action; optional: value)',
              'POST /wait': 'Wait for condition (optional: for, timeout)',
              'GET /screenshot': 'Take screenshot',
              'POST /close': 'Close browser',
              'GET /status': 'Check server status',
            },
          }, { headers, status: 404 });
      }
    } catch (err) {
      return Response.json({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      }, { headers, status: 500 });
    }
  },
});

console.log(`Browser Tools Server running on http://localhost:${PORT}`);
console.log('Endpoints: /launch, /navigate, /snapshot, /search, /find, /act, /wait, /screenshot, /close, /status');
