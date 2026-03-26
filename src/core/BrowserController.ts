import { chromium } from 'playwright';
import type { Browser, Page, BrowserContext, ElementHandle } from 'playwright';
import { RefManager } from './RefManager';
import { DiffTracker } from './DiffTracker';
import { ScreenshotAdvisor } from './ScreenshotAdvisor';
import type { PageAnalysis } from './ScreenshotAdvisor';
import type { ScreenshotSuggestion } from '../types';
import {
  extractSemanticLayer,
  extractSpatialLayer,
  computeSpatialRelations,
  extractDomLayer,
  extractInteractiveLayer,
  isInterestingElement,
} from '../layers';
import type {
  PageContext,
  BrowserElement,
  SnapshotResponse,
  SnapshotParams,
  FindParams,
  ActParams,
  ExtractParams,
  WaitParams,
  ScreenshotParams,
  BoundingBox,
  ActionResult,
  ElementRef,
  LayerType,
  ChangeSignificance,
} from '../types';

export interface BrowserControllerOptions {
  headless?: boolean;
  viewport?: { width: number; height: number };
  userAgent?: string;
  stealth?: boolean;
}

// Stealth script to evade bot detection
const STEALTH_SCRIPT = `
  // Remove webdriver property
  Object.defineProperty(navigator, 'webdriver', {
    get: () => undefined,
  });

  // Mock plugins
  Object.defineProperty(navigator, 'plugins', {
    get: () => {
      const plugins = [
        { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
        { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
        { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' },
      ];
      plugins.item = (i) => plugins[i] || null;
      plugins.namedItem = (name) => plugins.find(p => p.name === name) || null;
      plugins.refresh = () => {};
      return plugins;
    },
  });

  // Mock mimeTypes
  Object.defineProperty(navigator, 'mimeTypes', {
    get: () => {
      const mimeTypes = [
        { type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' },
      ];
      mimeTypes.item = (i) => mimeTypes[i] || null;
      mimeTypes.namedItem = (name) => mimeTypes.find(m => m.type === name) || null;
      return mimeTypes;
    },
  });

  // Mock languages
  Object.defineProperty(navigator, 'languages', {
    get: () => ['en-US', 'en'],
  });

  // Mock permissions
  const originalQuery = window.navigator.permissions?.query;
  if (originalQuery) {
    window.navigator.permissions.query = (parameters) => (
      parameters.name === 'notifications' ?
        Promise.resolve({ state: Notification.permission }) :
        originalQuery(parameters)
    );
  }

  // Mock chrome runtime
  window.chrome = {
    runtime: {
      connect: () => {},
      sendMessage: () => {},
      onMessage: { addListener: () => {} },
    },
    loadTimes: () => {},
    csi: () => {},
    app: {},
  };

  // Fix iframe contentWindow
  const originalContentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    get: function() {
      const result = originalContentWindow?.get?.call(this);
      if (result) {
        try {
          Object.defineProperty(result.navigator, 'webdriver', { get: () => undefined });
        } catch {}
      }
      return result;
    },
  });

  // Prevent detection via toString
  const originalToString = Function.prototype.toString;
  Function.prototype.toString = function() {
    if (this === navigator.webdriver) return 'function webdriver() { [native code] }';
    return originalToString.call(this);
  };
`;

interface PaginationCache {
  handles: ElementHandle<Element>[];
  filterHash: string;
  timestamp: number;
}

export class BrowserController {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private refManager: RefManager;
  private diffTracker: DiffTracker;
  private screenshotAdvisor: ScreenshotAdvisor;
  private sessionId: string;
  private mutationObserverInstalled = false;
  private paginationCache: PaginationCache | null = null;
  private readonly PAGINATION_CACHE_TTL = 30000; // 30 seconds

  constructor() {
    this.refManager = new RefManager();
    this.diffTracker = new DiffTracker();
    this.screenshotAdvisor = new ScreenshotAdvisor();
    this.sessionId = `s_${Date.now().toString(36)}`;
  }

  async launch(options: BrowserControllerOptions = {}): Promise<void> {
    const stealth = options.stealth ?? true;

    // Use realistic User-Agent (Chrome 120 on macOS)
    const defaultUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

    this.browser = await chromium.launch({
      headless: options.headless ?? true,
      args: [
        // Stealth args
        ...(stealth ? [
          '--disable-blink-features=AutomationControlled',
          '--disable-features=IsolateOrigins,site-per-process',
          '--disable-site-isolation-trials',
        ] : []),
        // Reduce GPU CPU usage
        '--disable-gpu',
        '--disable-software-rasterizer',
        '--disable-dev-shm-usage',
      ],
    });

    this.context = await this.browser.newContext({
      viewport: options.viewport ?? { width: 1280, height: 720 },
      userAgent: options.userAgent ?? defaultUserAgent,
      locale: 'en-US',
      timezoneId: 'America/Los_Angeles',
    });

    // Inject stealth script before any page loads
    if (stealth) {
      await this.context.addInitScript(STEALTH_SCRIPT);
    }

    this.page = await this.context.newPage();

    // Set up navigation listener to reset refs, diff tracker, pagination cache, and screenshot advisor
    this.page.on('framenavigated', (frame) => {
      if (frame === this.page?.mainFrame()) {
        this.refManager.reset();
        this.diffTracker.reset();
        this.screenshotAdvisor.reset();
        this.paginationCache = null;
        this.mutationObserverInstalled = false;
      }
    });
  }

  async connect(wsEndpoint: string): Promise<void> {
    this.browser = await chromium.connectOverCDP(wsEndpoint);
    const contexts = this.browser.contexts();
    this.context = contexts[0] || await this.browser.newContext();
    const pages = this.context.pages();
    this.page = pages[0] || await this.context.newPage();

    // Set up navigation listener
    this.page.on('framenavigated', (frame) => {
      if (frame === this.page?.mainFrame()) {
        this.refManager.reset();
        this.diffTracker.reset();
        this.screenshotAdvisor.reset();
        this.paginationCache = null;
        this.mutationObserverInstalled = false;
      }
    });
  }

  async navigate(url: string): Promise<PageContext> {
    if (!this.page) throw new Error('Browser not launched');

    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    await this.installMutationObserver();

    return this.getPageContext();
  }

  private async installMutationObserver(): Promise<void> {
    if (!this.page || this.mutationObserverInstalled) return;

    await this.page.evaluate(() => {
      if ((window as any).__aiMutationCount !== undefined) return;

      (window as any).__aiMutationCount = 0;

      const observer = new MutationObserver((mutations) => {
        // Filter out insignificant mutations
        const significant = mutations.filter((m) => {
          if (m.type === 'attributes' && m.attributeName === 'style') {
            // Ignore pure style changes
            return false;
          }
          return true;
        });

        if (significant.length > 0) {
          (window as any).__aiMutationCount++;
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'disabled', 'hidden', 'aria-hidden', 'aria-expanded'],
      });
    });

    this.mutationObserverInstalled = true;
  }

  private async syncMutationEpoch(): Promise<void> {
    if (!this.page) return;

    const serverCount = await this.page.evaluate(() => (window as any).__aiMutationCount || 0);
    const currentEpoch = this.refManager.getCurrentEpoch();

    // If server has more mutations, increment our epoch
    while (this.refManager.getCurrentEpoch() < serverCount) {
      this.refManager.incrementEpoch();
    }
  }

  private getPageContext(): PageContext {
    if (!this.page) throw new Error('Browser not launched');

    return {
      sessionId: this.sessionId,
      pageId: this.refManager.getPageId(),
      mutationEpoch: this.refManager.getCurrentEpoch(),
      url: this.page.url(),
      title: '', // Will be filled async
    };
  }

  async snapshot(params: SnapshotParams = {}): Promise<SnapshotResponse> {
    if (!this.page) throw new Error('Browser not launched');

    await this.syncMutationEpoch();

    const {
      layers = ['semantic', 'spatial', 'dom', 'interactive'],
      filter = {},
      budget = {},
      includeSpatialRelations = false,
      trackChanges = false,
      continueToken,
    } = params;

    const {
      viewportOnly = true,
      interactiveOnly = false,
      selector,
      searchText,
      roles,
    } = filter;

    const { maxElements = 100, maxTokensEstimate = 8000 } = budget;

    // Create hash of filter params for cache validation
    const filterHash = JSON.stringify({ viewportOnly, interactiveOnly, selector, searchText, roles });

    // Parse continuation token
    let offset = 0;
    if (continueToken) {
      try {
        const decoded = JSON.parse(Buffer.from(continueToken, 'base64').toString());
        if (decoded.filterHash === filterHash && decoded.offset !== undefined) {
          offset = decoded.offset;
        }
      } catch {
        // Invalid token, start fresh
      }
    }

    // Check if we can use cached handles
    let interestingHandles: ElementHandle<Element>[];
    const now = Date.now();
    const cacheValid =
      this.paginationCache &&
      this.paginationCache.filterHash === filterHash &&
      now - this.paginationCache.timestamp < this.PAGINATION_CACHE_TTL;

    if (cacheValid && this.paginationCache) {
      interestingHandles = this.paginationCache.handles;
    } else {
      // Get elements to process
      let handles: ElementHandle<Element>[];

      if (selector) {
        handles = await this.page.$$(selector);
      } else {
        // Get all potentially interesting elements
        handles = await this.page.$$('body *');
      }

      // Filter to interesting elements (collect ALL of them for pagination)
      interestingHandles = [];

      for (const handle of handles) {
        // Apply filters
        if (interactiveOnly) {
          const isInteractive = await isInterestingElement(handle);
          if (!isInteractive) continue;
        }

        if (viewportOnly) {
          const bbox = await handle.boundingBox();
          const viewport = await this.page.viewportSize();
          if (!bbox || !viewport) continue;

          const inViewport =
            bbox.x < viewport.width &&
            bbox.y < viewport.height &&
            bbox.x + bbox.width > 0 &&
            bbox.y + bbox.height > 0;

          if (!inViewport) continue;
        }

        if (searchText) {
          const text = await handle.textContent();
          if (!text?.toLowerCase().includes(searchText.toLowerCase())) continue;
        }

        if (roles && roles.length > 0) {
          const semantic = await extractSemanticLayer(handle);
          if (!roles.includes(semantic.role)) continue;
        }

        // Always filter out non-interesting by default
        const interesting = await isInterestingElement(handle);
        if (!interesting) continue;

        interestingHandles.push(handle);

        // Limit total collection to avoid memory issues (10x maxElements as reasonable cap)
        if (interestingHandles.length >= maxElements * 10) break;
      }

      // Cache for pagination
      this.paginationCache = {
        handles: interestingHandles,
        filterHash,
        timestamp: now,
      };
    }

    // Apply pagination offset
    const totalAvailable = interestingHandles.length;
    const paginatedHandles = interestingHandles.slice(offset, offset + maxElements);

    // Build elements with requested layers
    const elements: BrowserElement[] = [];
    const elementData: { ref: ElementRef; handle: ElementHandle; bbox: BoundingBox }[] = [];
    let tokensEstimate = 0;

    for (const handle of paginatedHandles) {
      const selector = await this.getUniqueSelector(handle);
      const ref = await this.refManager.createRef(handle, selector);
      const refStatus = await this.refManager.getStatus(ref);

      const element: BrowserElement = {
        ref,
        refStatus,
        layers: {},
      };

      if (layers.includes('semantic')) {
        element.layers.semantic = await extractSemanticLayer(handle);
        tokensEstimate += 50; // rough estimate
      }

      if (layers.includes('spatial')) {
        element.layers.spatial = await extractSpatialLayer(handle, this.page!, this.refManager);
        tokensEstimate += 40;

        // Collect data for spatial relations computation
        if (includeSpatialRelations && element.layers.spatial) {
          elementData.push({
            ref,
            handle,
            bbox: element.layers.spatial.bbox,
          });
        }
      }

      if (layers.includes('dom')) {
        element.layers.dom = await extractDomLayer(handle);
        tokensEstimate += 60;
      }

      if (layers.includes('interactive')) {
        element.layers.interactive = await extractInteractiveLayer(handle);
        tokensEstimate += 30;
      }

      elements.push(element);

      if (tokensEstimate >= maxTokensEstimate) break;
    }

    // Second pass: compute spatial relations if requested
    if (includeSpatialRelations && layers.includes('spatial')) {
      for (let i = 0; i < elements.length; i++) {
        const element = elements[i];
        const data = elementData[i];

        if (element?.layers.spatial && data) {
          // Compute relations against all other elements
          const otherElements = elementData.filter((_, idx) => idx !== i);
          element.layers.spatial.spatialRelations = await computeSpatialRelations(
            data.handle,
            otherElements
          );
          tokensEstimate += 50; // Additional tokens for relations
        }
      }
    }

    // Third pass: resolve form refs (with caching to avoid duplicates)
    if (layers.includes('interactive')) {
      const formRefCache = new Map<string, ElementRef>();

      for (const element of elements) {
        if (element.layers.interactive?.formContext?._formSelector) {
          const formSelector = element.layers.interactive.formContext._formSelector;

          // Check cache first
          let formRef = formRefCache.get(formSelector);

          if (!formRef) {
            // Query and create ref for this form
            try {
              const formHandle = await this.page!.$(formSelector);
              if (formHandle) {
                const formSelectorUnique = await this.getUniqueSelector(formHandle);
                formRef = await this.refManager.createRef(formHandle, formSelectorUnique);
                formRefCache.set(formSelector, formRef);
              }
            } catch {
              // Failed to resolve form
            }
          }

          if (formRef) {
            element.layers.interactive.formContext.formRef = formRef;
          }

          // Remove internal selector from output
          delete element.layers.interactive.formContext._formSelector;
        }
      }
    }

    const context = this.getPageContext();
    context.title = await this.page.title();

    // Calculate pagination info
    const nextOffset = offset + elements.length;
    const hasMore = nextOffset < totalAvailable;

    // Generate continuation token if there are more elements
    let nextContinueToken: string | null = null;
    if (hasMore) {
      nextContinueToken = Buffer.from(
        JSON.stringify({ filterHash, offset: nextOffset })
      ).toString('base64');
    }

    const response: SnapshotResponse = {
      context,
      elements,
      pagination:
        totalAvailable > maxElements || offset > 0
          ? {
              returned: elements.length,
              totalAvailable,
              hasMore,
              continueToken: nextContinueToken,
            }
          : undefined,
      budgetUsed: {
        elements: elements.length,
        tokensEstimate,
      },
    };

    // Compute diff if tracking changes
    if (trackChanges) {
      if (this.diffTracker.hasPreviousSnapshot()) {
        response.diff = this.diffTracker.computeDiff(response);
      } else {
        // First snapshot - just record it
        this.diffTracker.recordSnapshot(response);
      }
    }

    return response;
  }

  async find(params: FindParams): Promise<BrowserElement[]> {
    if (!this.page) throw new Error('Browser not launched');

    const { byRole, byText, bySelector, near, visibleOnly = true, limit = 10 } = params;

    let handles: ElementHandle<Element>[] = [];

    if (bySelector) {
      handles = await this.page.$$(bySelector);
    } else if (byRole) {
      handles = (await this.page.getByRole(byRole as any, { name: byText }).elementHandles()) as ElementHandle<Element>[];
    } else if (byText) {
      handles = (await this.page.getByText(byText).elementHandles()) as ElementHandle<Element>[];
    }

    // Filter by visibility
    if (visibleOnly) {
      const visibleHandles: ElementHandle<Element>[] = [];
      for (const handle of handles) {
        if (await handle.isVisible()) {
          visibleHandles.push(handle);
        }
      }
      handles = visibleHandles;
    }

    // Limit results
    handles = handles.slice(0, limit);

    // Build elements
    const elements: BrowserElement[] = [];
    for (const handle of handles) {
      const selector = await this.getUniqueSelector(handle);
      const ref = await this.refManager.createRef(handle, selector);
      const refStatus = await this.refManager.getStatus(ref);

      elements.push({
        ref,
        refStatus,
        layers: {
          semantic: await extractSemanticLayer(handle),
          spatial: await extractSpatialLayer(handle, this.page!, this.refManager),
        },
      });
    }

    return elements;
  }

  async act(params: ActParams): Promise<ActionResult> {
    if (!this.page) throw new Error('Browser not launched');

    const { ref, action, value, options = {} } = params;
    const handle = await this.refManager.getHandle(ref);

    if (!handle) {
      // Track this as a failed action
      const screenshotSuggestion = this.screenshotAdvisor.recordFailedAction(ref);

      return {
        success: false,
        error: `Element ${ref} not found or no longer valid`,
        settled: true,
        changes: { level: 'none', newInteractiveCount: 0, removedCount: 0, modifiedRefs: [] },
        recommendResnapshot: true,
        screenshotSuggestion: screenshotSuggestion || undefined,
      };
    }

    const beforeEpoch = this.refManager.getCurrentEpoch();

    try {
      switch (action) {
        case 'click':
          await handle.click({
            button: options.button,
            modifiers: options.modifiers,
            force: options.force,
          });
          break;

        case 'dblclick':
          await handle.dblclick({
            button: options.button,
            modifiers: options.modifiers,
          });
          break;

        case 'type':
          if (value === undefined) throw new Error('Value required for type action');
          await handle.fill(value);
          break;

        case 'clear':
          await handle.fill('');
          break;

        case 'select':
          if (value === undefined) throw new Error('Value required for select action');
          await (handle as ElementHandle<HTMLSelectElement>).selectOption(value);
          break;

        case 'check':
          await (handle as ElementHandle<HTMLInputElement>).check();
          break;

        case 'uncheck':
          await (handle as ElementHandle<HTMLInputElement>).uncheck();
          break;

        case 'focus':
          await handle.focus();
          break;

        case 'blur':
          await handle.evaluate((el) => (el as HTMLElement).blur());
          break;

        case 'hover':
          await handle.hover();
          break;

        case 'scroll':
          await handle.evaluate((el, scrollValue) => {
            (el as HTMLElement).scrollTop = parseInt(scrollValue || '0', 10);
          }, value);
          break;

        case 'scrollIntoView':
          await handle.scrollIntoViewIfNeeded();
          break;

        default:
          throw new Error(`Unknown action: ${action}`);
      }

      // Wait a bit for any reactions
      await this.page.waitForTimeout(100);
      await this.syncMutationEpoch();

      const afterEpoch = this.refManager.getCurrentEpoch();
      const changes = await this.detectChanges(beforeEpoch, afterEpoch);

      // Track successful action
      this.screenshotAdvisor.recordSuccessfulAction();

      return {
        success: true,
        settled: true,
        changes,
        recommendResnapshot: changes.level !== 'none',
      };
    } catch (error) {
      // Track failed action and get screenshot suggestion
      const screenshotSuggestion = this.screenshotAdvisor.recordFailedAction(ref);

      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        settled: true,
        changes: { level: 'none', newInteractiveCount: 0, removedCount: 0, modifiedRefs: [] },
        recommendResnapshot: false,
        screenshotSuggestion: screenshotSuggestion || undefined,
      };
    }
  }

  async extract(params: ExtractParams): Promise<Record<string, any>[]> {
    if (!this.page) throw new Error('Browser not launched');

    const { refs, selector, format = 'text', includeChildren = false } = params;

    const results: Record<string, any>[] = [];

    if (refs) {
      for (const ref of refs) {
        const handle = await this.refManager.getHandle(ref);
        if (!handle) continue;

        const data = await this.extractFromHandle(handle, format, includeChildren);
        results.push({ ref, ...data });
      }
    } else if (selector) {
      const handles = await this.page.$$(selector);
      for (const handle of handles) {
        const data = await this.extractFromHandle(handle, format, includeChildren);
        results.push(data);
      }
    }

    return results;
  }

  private async extractFromHandle(
    handle: ElementHandle,
    format: string,
    includeChildren: boolean
  ): Promise<Record<string, any>> {
    switch (format) {
      case 'text':
        return { text: await handle.textContent() };

      case 'html':
        return {
          html: await handle.evaluate((el) => (el as Element).outerHTML),
        };

      case 'structured':
        return await handle.evaluate((el, withChildren) => {
          function extractNode(node: Element): any {
            const result: any = {
              tag: node.tagName.toLowerCase(),
              text: Array.from(node.childNodes)
                .filter((n) => n.nodeType === Node.TEXT_NODE)
                .map((n) => n.textContent?.trim())
                .filter(Boolean)
                .join(' '),
            };

            // Get key attributes
            const attrs: Record<string, string> = {};
            for (const attr of ['href', 'src', 'alt', 'title', 'value', 'data-id']) {
              const val = node.getAttribute(attr);
              if (val) attrs[attr] = val;
            }
            if (Object.keys(attrs).length > 0) {
              result.attrs = attrs;
            }

            // Recurse if requested
            if (withChildren && node.children.length > 0) {
              result.children = Array.from(node.children).map(extractNode);
            }

            return result;
          }

          return extractNode(el as Element);
        }, includeChildren);

      default:
        return { text: await handle.textContent() };
    }
  }

  async wait(params: WaitParams): Promise<boolean> {
    if (!this.page) throw new Error('Browser not launched');

    const { for: waitFor, selector, timeout = 5000 } = params;

    try {
      switch (waitFor) {
        case 'network_idle':
          await this.page.waitForLoadState('networkidle', { timeout });
          break;

        case 'selector':
          if (!selector) throw new Error('Selector required');
          await this.page.waitForSelector(selector, { timeout });
          break;

        case 'mutation':
          const currentEpoch = this.refManager.getCurrentEpoch();
          await this.page.waitForFunction(
            (epoch) => (window as any).__aiMutationCount > epoch,
            currentEpoch,
            { timeout }
          );
          await this.syncMutationEpoch();
          break;

        case 'timeout':
          await this.page.waitForTimeout(timeout);
          break;
      }

      return true;
    } catch {
      return false;
    }
  }

  async screenshot(params: ScreenshotParams = {}): Promise<Buffer> {
    if (!this.page) throw new Error('Browser not launched');

    const { region = 'viewport', ref, format = 'png', quality } = params;

    if (region === 'element' && ref) {
      const handle = await this.refManager.getHandle(ref);
      if (!handle) throw new Error(`Element ${ref} not found`);
      return await handle.screenshot({ type: format, quality });
    }

    return await this.page.screenshot({
      fullPage: region === 'full',
      type: format,
      quality,
    });
  }

  private async detectChanges(beforeEpoch: number, afterEpoch: number): Promise<ChangeSignificance> {
    if (beforeEpoch === afterEpoch) {
      return {
        level: 'none',
        newInteractiveCount: 0,
        removedCount: 0,
        modifiedRefs: [],
      };
    }

    // Check URL change
    const urlChanged = this.page?.url() !== this.getPageContext().url;
    if (urlChanged) {
      return {
        level: 'navigation',
        hint: 'url_changed',
        newInteractiveCount: 0,
        removedCount: 0,
        modifiedRefs: [],
      };
    }

    const epochDiff = afterEpoch - beforeEpoch;

    return {
      level: epochDiff > 3 ? 'major' : 'minor',
      hint: epochDiff > 3 ? 'significant_dom_change' : undefined,
      newInteractiveCount: 0, // Would need full diff to know
      removedCount: 0,
      modifiedRefs: [],
    };
  }

  private async getUniqueSelector(handle: ElementHandle): Promise<string> {
    return await handle.evaluate((el: Element) => {
      if (el.id) return `#${CSS.escape(el.id)}`;

      const parts: string[] = [];
      let current: Element | null = el;

      while (current && current !== document.documentElement) {
        let selector = current.tagName.toLowerCase();
        const parentEl: Element | null = current.parentElement;

        if (parentEl) {
          const siblings = Array.from(parentEl.children).filter(
            (s): s is Element => s.tagName === current!.tagName
          );
          if (siblings.length > 1) {
            const index = siblings.indexOf(current) + 1;
            selector += `:nth-of-type(${index})`;
          }
        }

        parts.unshift(selector);
        current = parentEl;
      }

      return parts.join(' > ');
    });
  }

  /**
   * Analyze the page to determine if a screenshot would be helpful
   */
  async analyzeForScreenshot(): Promise<PageAnalysis> {
    if (!this.page) throw new Error('Browser not launched');
    return await this.screenshotAdvisor.analyzePage(this.page);
  }

  /**
   * Get screenshot suggestions based on a snapshot
   */
  getScreenshotSuggestions(snapshot: SnapshotResponse): ScreenshotSuggestion[] {
    return this.screenshotAdvisor.analyzeSnapshot(snapshot);
  }

  /**
   * Convenience method: Find a search box, type query, and submit
   * Returns the search results or throws if search box not found
   */
  async search(query: string): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    // Find search input
    const searchInputs = await this.find({
      byRole: 'searchbox',
      visibleOnly: true,
      limit: 5,
    });

    let searchInput = searchInputs[0];

    // Fallback: try combobox or textbox with search-related attributes
    if (!searchInput) {
      const snapshot = await this.snapshot({
        layers: ['semantic', 'dom'],
        filter: { interactiveOnly: true },
        budget: { maxElements: 50 },
      });

      searchInput = snapshot.elements.find(
        (el) =>
          (el.layers.semantic?.role === 'combobox' ||
           el.layers.semantic?.role === 'textbox') &&
          (el.layers.semantic?.name?.toLowerCase().includes('search') ||
           el.layers.dom?.selector?.toLowerCase().includes('search') ||
           el.layers.dom?.attributes?.['type'] === 'search' ||
           el.layers.dom?.attributes?.['placeholder']?.toLowerCase().includes('search'))
      );
    }

    if (!searchInput) {
      return { success: false, error: 'Could not find search input' };
    }

    // Click to focus
    await this.act({ ref: searchInput.ref, action: 'click' });

    // Type the query
    await this.act({ ref: searchInput.ref, action: 'type', value: query });

    // Find and click search button, or press Enter
    const snapshot = await this.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 30 },
    });

    const searchButton = snapshot.elements.find(
      (el) =>
        el.layers.semantic?.role === 'button' &&
        (el.layers.semantic?.name?.toLowerCase().includes('search') ||
         el.layers.dom?.attributes?.['aria-label']?.toLowerCase().includes('search'))
    );

    if (searchButton) {
      await this.act({ ref: searchButton.ref, action: 'click' });
    } else {
      // Press Enter on the search input
      await this.page.keyboard.press('Enter');
    }

    // Wait for results
    await this.wait({ for: 'network_idle', timeout: 5000 });

    return { success: true };
  }

  /**
   * Convenience method: Find clickable elements matching a text pattern
   * Useful for finding videos, articles, links by their visible text
   */
  async findClickable(options: {
    text?: string;
    pattern?: RegExp;
    href?: string;
    limit?: number;
  }): Promise<BrowserElement[]> {
    if (!this.page) throw new Error('Browser not launched');

    const { text, pattern, href, limit = 10 } = options;

    // Use selectors for href matching
    let selectorMatches: BrowserElement[] = [];
    if (href) {
      selectorMatches = await this.find({
        bySelector: `a[href*="${href}"]`,
        visibleOnly: true,
        limit: limit * 2,
      });
    }

    // Get snapshot for text matching
    const snapshot = await this.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true, viewportOnly: false },
      budget: { maxElements: 100 },
    });

    const textMatches = snapshot.elements.filter((el) => {
      const name = el.layers.semantic?.name?.toLowerCase() || '';
      const elHref = el.layers.semantic?.href || el.layers.dom?.attributes?.['href'] || '';

      // Check text match
      if (text && name.includes(text.toLowerCase())) {
        return true;
      }

      // Check regex match
      if (pattern && pattern.test(name)) {
        return true;
      }

      // Check href match
      if (href && elHref.includes(href)) {
        return true;
      }

      return false;
    });

    // Combine and dedupe results
    const seenRefs = new Set<string>();
    const results: BrowserElement[] = [];

    for (const el of [...selectorMatches, ...textMatches]) {
      if (!seenRefs.has(el.ref) && results.length < limit) {
        seenRefs.add(el.ref);
        results.push(el);
      }
    }

    return results;
  }

  /**
   * Click on an element by its visible text content
   */
  async clickByText(text: string, options: { exact?: boolean; force?: boolean } = {}): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.getByText(text, { exact: options.exact ?? false }).first().click({ force: options.force });
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Click on an element by label text (for form controls)
   */
  async clickByLabel(label: string, options: { force?: boolean } = {}): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.getByLabel(label).first().click({ force: options.force });
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Get the topmost element at a specific point (x, y coordinates)
   * This is the Composite View approach - understanding visual stacking
   */
  async elementAtPoint(x: number, y: number): Promise<BrowserElement | null> {
    if (!this.page) throw new Error('Browser not launched');

    const elementInfo = await this.page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;

      // Get element info for identification
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);

      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        className: el.className?.toString() || null,
        text: el.textContent?.trim().slice(0, 100) || null,
        role: el.getAttribute('role') || null,
        ariaLabel: el.getAttribute('aria-label') || null,
        bbox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        zIndex: style.zIndex === 'auto' ? 0 : parseInt(style.zIndex) || 0,
        position: style.position,
      };
    }, { x, y });

    if (!elementInfo) return null;

    // Find the actual element handle
    let selector = elementInfo.tag;
    if (elementInfo.id) selector = `#${elementInfo.id}`;

    const handle = await this.page.$(selector);
    if (!handle) return null;

    const uniqueSelector = await this.getUniqueSelector(handle);
    const ref = await this.refManager.createRef(handle, uniqueSelector);
    const refStatus = await this.refManager.getStatus(ref);

    return {
      ref,
      refStatus,
      layers: {
        semantic: await extractSemanticLayer(handle),
        spatial: await extractSpatialLayer(handle, this.page!, this.refManager),
      },
    };
  }

  /**
   * Get visual layers - like Microsoft's Composite View
   * Returns elements grouped by their stacking order (z-index)
   */
  async getVisualLayers(): Promise<{
    layers: {
      zIndex: number;
      elements: { text: string | null; role: string | null; bbox: BoundingBox; isInteractive: boolean }[];
    }[];
  }> {
    if (!this.page) throw new Error('Browser not launched');
    const viewport = await this.page.viewportSize();

    const layersData = await this.page.evaluate((vp) => {
      const elementsByZ = new Map<number, any[]>();

      // Walk all elements
      const allElements = document.querySelectorAll('*');
      allElements.forEach(el => {
        const htmlEl = el as HTMLElement;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();

        // Skip hidden/tiny elements
        if (style.display === 'none' || rect.width < 5 || rect.height < 5) return;

        // Skip elements outside viewport
        if (vp && (rect.right < 0 || rect.bottom < 0 || rect.left > vp.width || rect.top > vp.height)) return;

        // Calculate effective z-index
        let zIndex = 0;
        if (style.zIndex !== 'auto') zIndex = parseInt(style.zIndex) || 0;
        if (style.position === 'fixed') zIndex += 10000;
        if (style.position === 'absolute') zIndex += 1000;

        // Check if interactive
        const isInteractive =
          el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT' ||
          el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' ||
          el.getAttribute('role') === 'button' || el.getAttribute('onclick') !== null ||
          htmlEl.tabIndex >= 0;

        const info = {
          text: el.textContent?.trim().slice(0, 50) || null,
          role: el.getAttribute('role') || el.tagName.toLowerCase(),
          bbox: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
          isInteractive,
        };

        const existing = elementsByZ.get(zIndex) || [];
        existing.push(info);
        elementsByZ.set(zIndex, existing);
      });

      // Convert to sorted array
      const sortedZIndexes = Array.from(elementsByZ.keys()).sort((a, b) => b - a);
      return sortedZIndexes.map(z => ({
        zIndex: z,
        elements: (elementsByZ.get(z) || []).filter((e: any) => e.isInteractive).slice(0, 15),
      })).filter(layer => layer.elements.length > 0).slice(0, 10);
    }, viewport);

    return { layers: layersData };
  }

  /**
   * Press a keyboard key (Escape, Enter, Tab, etc.)
   */
  async pressKey(key: string): Promise<{ success: boolean }> {
    if (!this.page) throw new Error('Browser not launched');
    await this.page.keyboard.press(key);
    return { success: true };
  }

  /**
   * Click at specific coordinates (x, y)
   * Useful when you know position from visual_layers but don't have a ref
   */
  async clickAtPoint(x: number, y: number): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.mouse.click(x, y);
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Scroll the page or a specific element
   */
  async scroll(options: { direction: 'up' | 'down' | 'left' | 'right'; amount?: number; selector?: string }): Promise<{ success: boolean }> {
    if (!this.page) throw new Error('Browser not launched');

    const amount = options.amount ?? 300;

    if (options.selector) {
      // Scroll within a specific element
      await this.page.evaluate(({ sel, dir, amt }) => {
        const el = document.querySelector(sel);
        if (el) {
          if (dir === 'down') el.scrollTop += amt;
          else if (dir === 'up') el.scrollTop -= amt;
          else if (dir === 'right') el.scrollLeft += amt;
          else if (dir === 'left') el.scrollLeft -= amt;
        }
      }, { sel: options.selector, dir: options.direction, amt: amount });
    } else {
      // Scroll the page
      const deltaX = options.direction === 'right' ? amount : options.direction === 'left' ? -amount : 0;
      const deltaY = options.direction === 'down' ? amount : options.direction === 'up' ? -amount : 0;
      await this.page.mouse.wheel(deltaX, deltaY);
    }

    return { success: true };
  }

  /**
   * Get all visible text on the page (useful for understanding context)
   */
  async getVisibleText(): Promise<{ text: string }> {
    if (!this.page) throw new Error('Browser not launched');

    const text = await this.page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const texts: string[] = [];
      let node;

      while (node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent) {
          const style = getComputedStyle(parent);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            const trimmed = node.textContent?.trim();
            if (trimmed && trimmed.length > 2) {
              texts.push(trimmed);
            }
          }
        }
      }

      // Dedupe and join
      return [...new Set(texts)].join('\n');
    });

    return { text };
  }

  /**
   * Select a radio button, checkbox, or dropdown option by its visible label
   */
  async selectOption(label: string): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      // Try clicking the label directly (works for radio/checkbox)
      const labelEl = this.page.getByText(label, { exact: false });
      if (await labelEl.count() > 0) {
        await labelEl.first().click({ force: true });
        return { success: true };
      }

      // Try getByLabel
      const inputEl = this.page.getByLabel(label);
      if (await inputEl.count() > 0) {
        await inputEl.first().click({ force: true });
        return { success: true };
      }

      return { success: false, error: `Could not find option with label: ${label}` };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Fill a form field by its label
   */
  async fillField(label: string, value: string): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.getByLabel(label).fill(value);
      return { success: true };
    } catch (err) {
      // Try by placeholder
      try {
        await this.page.getByPlaceholder(label).fill(value);
        return { success: true };
      } catch {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  }

  /**
   * Force click at a specific point using JavaScript - bypasses all Playwright actionability checks
   * This is useful when overlays or other elements are intercepting clicks
   */
  async forceClick(options: { x: number; y: number } | { text: string } | { selector: string }): Promise<{ success: boolean; error?: string; clicked?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      if ('x' in options && 'y' in options) {
        // Click at coordinates using JavaScript
        const result = await this.page.evaluate(({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          if (!el) return { success: false, error: 'No element at point' };

          // Dispatch events like a real click
          const events = ['mousedown', 'mouseup', 'click'];
          for (const eventType of events) {
            const event = new MouseEvent(eventType, {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: x,
              clientY: y,
            });
            el.dispatchEvent(event);
          }

          return { success: true, clicked: el.textContent?.trim().slice(0, 50) || el.tagName };
        }, { x: options.x, y: options.y });
        return result;
      } else if ('text' in options) {
        // Find element by text - prioritize interactive elements
        const result = await this.page.evaluate((searchText) => {
          const searchLower = searchText.toLowerCase();

          // Priority 1: Buttons, links, inputs with matching text/label
          const interactiveSelectors = 'button, a, input[type="submit"], input[type="button"], [role="button"], [role="link"], label';
          for (const el of document.querySelectorAll(interactiveSelectors)) {
            const text = el.textContent?.trim().toLowerCase() || '';
            const ariaLabel = el.getAttribute('aria-label')?.toLowerCase() || '';
            const title = el.getAttribute('title')?.toLowerCase() || '';

            if (text.includes(searchLower) || ariaLabel.includes(searchLower) || title.includes(searchLower)) {
              (el as HTMLElement).click();
              return { success: true, clicked: el.textContent?.trim().slice(0, 50) || el.tagName };
            }
          }

          // Priority 2: Any element with matching text (leaf nodes first)
          const allElements = Array.from(document.querySelectorAll('*'));
          // Sort by depth (deeper = more specific)
          allElements.sort((a, b) => {
            const depthA = a.querySelectorAll('*').length;
            const depthB = b.querySelectorAll('*').length;
            return depthA - depthB; // Fewer children = more specific
          });

          for (const el of allElements) {
            if (el.textContent?.toLowerCase().includes(searchLower) && el.children.length === 0) {
              (el as HTMLElement).click();
              return { success: true, clicked: el.textContent?.trim().slice(0, 50) || el.tagName };
            }
          }

          return { success: false, error: `No element found with text: ${searchText}` };
        }, options.text);
        return result;
      } else {
        // Force click by selector
        const result = await this.page.evaluate((sel) => {
          const el = document.querySelector(sel);
          if (!el) return { success: false, error: `No element found: ${sel}` };
          (el as HTMLElement).click();
          return { success: true, clicked: el.textContent?.trim().slice(0, 50) || el.tagName };
        }, options.selector);
        return result;
      }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Find all scrollable containers on the page (useful for modals with scrollable content)
   */
  async findScrollableContainers(): Promise<{
    containers: {
      selector: string;
      scrollTop: number;
      scrollHeight: number;
      clientHeight: number;
      canScrollDown: boolean;
      canScrollUp: boolean;
      bbox: BoundingBox;
      zIndex: number;
    }[];
  }> {
    if (!this.page) throw new Error('Browser not launched');

    const containers = await this.page.evaluate(() => {
      const result: any[] = [];
      const allElements = document.querySelectorAll('*');

      allElements.forEach((el, index) => {
        const htmlEl = el as HTMLElement;
        const style = getComputedStyle(el);

        // Check if element is scrollable
        const isScrollable =
          (style.overflowY === 'scroll' || style.overflowY === 'auto' ||
           style.overflowX === 'scroll' || style.overflowX === 'auto') &&
          (htmlEl.scrollHeight > htmlEl.clientHeight || htmlEl.scrollWidth > htmlEl.clientWidth);

        if (!isScrollable) return;

        const rect = el.getBoundingClientRect();
        if (rect.width < 50 || rect.height < 50) return; // Skip tiny elements

        // Generate a selector
        let selector = el.tagName.toLowerCase();
        if (el.id) selector = `#${el.id}`;
        else if (el.className) selector = `${el.tagName.toLowerCase()}.${el.className.toString().split(' ')[0]}`;

        // Calculate z-index
        let zIndex = 0;
        if (style.zIndex !== 'auto') zIndex = parseInt(style.zIndex) || 0;
        if (style.position === 'fixed') zIndex += 10000;
        if (style.position === 'absolute') zIndex += 1000;

        result.push({
          selector: `[data-scroll-idx="${index}"]`,
          scrollTop: htmlEl.scrollTop,
          scrollHeight: htmlEl.scrollHeight,
          clientHeight: htmlEl.clientHeight,
          canScrollDown: htmlEl.scrollTop + htmlEl.clientHeight < htmlEl.scrollHeight - 5,
          canScrollUp: htmlEl.scrollTop > 5,
          bbox: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
          zIndex,
        });

        // Mark element for later reference
        (el as HTMLElement).setAttribute('data-scroll-idx', String(index));
      });

      // Sort by z-index descending
      return result.sort((a, b) => b.zIndex - a.zIndex).slice(0, 10);
    });

    return { containers };
  }

  /**
   * Scroll within a specific container (modal, div, etc.)
   * Uses either coordinates to find the container or a selector
   */
  async scrollWithin(options: {
    selector?: string;
    x?: number;
    y?: number;
    direction: 'up' | 'down';
    amount?: number;
  }): Promise<{ success: boolean; error?: string; newScrollTop?: number }> {
    if (!this.page) throw new Error('Browser not launched');

    const amount = options.amount ?? 200;

    try {
      const result = await this.page.evaluate(({ sel, x, y, dir, amt }) => {
        let container: HTMLElement | null = null;

        if (sel) {
          container = document.querySelector(sel) as HTMLElement;
        } else if (x !== undefined && y !== undefined) {
          // Find scrollable container at point
          let el = document.elementFromPoint(x, y) as HTMLElement | null;
          while (el) {
            const style = getComputedStyle(el);
            if ((style.overflowY === 'scroll' || style.overflowY === 'auto') &&
                el.scrollHeight > el.clientHeight) {
              container = el;
              break;
            }
            el = el.parentElement;
          }
        }

        if (!container) {
          return { success: false, error: 'No scrollable container found' };
        }

        const before = container.scrollTop;
        if (dir === 'down') {
          container.scrollTop += amt;
        } else {
          container.scrollTop -= amt;
        }

        return { success: true, newScrollTop: container.scrollTop };
      }, { sel: options.selector, x: options.x, y: options.y, dir: options.direction, amt: amount });

      return result;
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Execute arbitrary JavaScript in the page context
   * This is a powerful escape hatch for complex scenarios
   */
  async evaluateJS<T = any>(code: string): Promise<{ success: boolean; result?: T; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      const result = await this.page.evaluate((js) => {
        // Using Function constructor to evaluate arbitrary code
        return new Function(js)();
      }, code);
      return { success: true, result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Get all modal/overlay elements currently on the page
   * Helps understand what's blocking interaction
   */
  async getOverlays(): Promise<{
    overlays: {
      selector: string;
      zIndex: number;
      bbox: BoundingBox;
      blocksInteraction: boolean;
      hasCloseButton: boolean;
      text: string | null;
    }[];
  }> {
    if (!this.page) throw new Error('Browser not launched');

    const overlays = await this.page.evaluate(() => {
      const result: any[] = [];
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      document.querySelectorAll('*').forEach((el, idx) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();

        // Check if element is likely an overlay/modal
        const isOverlay =
          (style.position === 'fixed' || style.position === 'absolute') &&
          (parseInt(style.zIndex) > 100 || style.zIndex === 'auto') &&
          rect.width > 100 && rect.height > 100 &&
          // Check if it covers significant portion of viewport
          (rect.width > viewportWidth * 0.3 || rect.height > viewportHeight * 0.3);

        if (!isOverlay) return;

        // Check if it blocks pointer events
        const blocksInteraction = style.pointerEvents !== 'none';

        // Check for close button
        const hasCloseButton = el.querySelector('[aria-label*="close" i], [class*="close" i], button:has(svg)') !== null;

        let zIndex = parseInt(style.zIndex) || 0;
        if (style.position === 'fixed') zIndex += 10000;

        (el as HTMLElement).setAttribute('data-overlay-idx', String(idx));

        result.push({
          selector: `[data-overlay-idx="${idx}"]`,
          zIndex,
          bbox: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
          blocksInteraction,
          hasCloseButton,
          text: el.textContent?.trim().slice(0, 100) || null,
        });
      });

      return result.sort((a, b) => b.zIndex - a.zIndex).slice(0, 15);
    });

    return { overlays };
  }

  /**
   * Dismiss an overlay by clicking outside of it or on its backdrop
   */
  async dismissOverlay(options?: { selector?: string }): Promise<{ success: boolean; dismissed?: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      const result = await this.page.evaluate((sel) => {
        let target: Element | null = null;

        if (sel) {
          target = document.querySelector(sel);
        } else {
          // Find topmost overlay with backdrop
          const overlays = Array.from(document.querySelectorAll('*')).filter(el => {
            const style = getComputedStyle(el);
            return (style.position === 'fixed' || style.position === 'absolute') &&
                   parseInt(style.zIndex) > 100 &&
                   el.clientWidth > 100 && el.clientHeight > 100;
          });

          // Sort by z-index and get topmost
          overlays.sort((a, b) => {
            const zA = parseInt(getComputedStyle(a).zIndex) || 0;
            const zB = parseInt(getComputedStyle(b).zIndex) || 0;
            return zB - zA;
          });

          target = overlays[0];
        }

        if (!target) return { success: false, error: 'No overlay found' };

        // Try clicking the backdrop (usually has pointer-events)
        const rect = target.getBoundingClientRect();

        // Click at the edge of the overlay (likely backdrop area)
        const event = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: rect.x + 5,
          clientY: rect.y + 5,
        });
        target.dispatchEvent(event);

        // Also try pressing Escape
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

        return { success: true, dismissed: true };
      }, options?.selector);

      // Wait a moment for any animations
      await this.page.waitForTimeout(100);

      return result;
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Double-click at coordinates or on an element
   */
  async doubleClick(options: { x: number; y: number } | { selector: string } | { text: string }): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      if ('x' in options && 'y' in options) {
        await this.page.mouse.dblclick(options.x, options.y);
      } else if ('selector' in options) {
        await this.page.dblclick(options.selector);
      } else if ('text' in options) {
        await this.page.getByText(options.text).first().dblclick();
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Right-click at coordinates or on an element
   */
  async rightClick(options: { x: number; y: number } | { selector: string } | { text: string }): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      if ('x' in options && 'y' in options) {
        await this.page.mouse.click(options.x, options.y, { button: 'right' });
      } else if ('selector' in options) {
        await this.page.click(options.selector, { button: 'right' });
      } else if ('text' in options) {
        await this.page.getByText(options.text).first().click({ button: 'right' });
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Drag from one point to another
   */
  async drag(options: { fromX: number; fromY: number; toX: number; toY: number }): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.mouse.move(options.fromX, options.fromY);
      await this.page.mouse.down();
      await this.page.mouse.move(options.toX, options.toY, { steps: 10 });
      await this.page.mouse.up();
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Type text into the currently focused element
   */
  async typeIntoFocused(text: string): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      await this.page.keyboard.type(text);
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Press Tab key multiple times and optionally press Enter when finding element with text
   */
  async tabNavigate(options: { times?: number; untilText?: string; thenPress?: string }): Promise<{ success: boolean; found?: boolean; focusedText?: string; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    const maxTabs = options.times ?? 20;

    try {
      for (let i = 0; i < maxTabs; i++) {
        await this.page.keyboard.press('Tab');
        await this.page.waitForTimeout(50);

        // Get currently focused element text
        const focusedText = await this.page.evaluate(() => {
          const el = document.activeElement;
          return el?.textContent?.trim().slice(0, 100) || el?.getAttribute('aria-label') || '';
        });

        if (options.untilText && focusedText.toLowerCase().includes(options.untilText.toLowerCase())) {
          if (options.thenPress) {
            await this.page.keyboard.press(options.thenPress);
          }
          return { success: true, found: true, focusedText };
        }
      }

      return { success: true, found: false };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Remove an element from the DOM by selector (escape hatch for stubborn overlays)
   */
  async removeElement(selector: string): Promise<{ success: boolean; removed?: number; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      const removed = await this.page.evaluate((sel) => {
        const elements = document.querySelectorAll(sel);
        elements.forEach(el => el.remove());
        return elements.length;
      }, selector);
      return { success: true, removed };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Hover over a point or element (useful for triggering hover states)
   */
  async hover(options: { x: number; y: number } | { selector: string } | { text: string }): Promise<{ success: boolean; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      if ('x' in options && 'y' in options) {
        await this.page.mouse.move(options.x, options.y);
      } else if ('selector' in options) {
        await this.page.hover(options.selector);
      } else if ('text' in options) {
        await this.page.getByText(options.text).first().hover();
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Smart popup dismisser - tries multiple strategies to close all popups/modals
   * Strategies: X buttons, action buttons (Accept/OK/Close), Escape key, clicking backdrop
   */
  async dismissAllPopups(): Promise<{ success: boolean; dismissed: number; strategies: string[] }> {
    if (!this.page) throw new Error('Browser not launched');

    const strategies: string[] = [];
    let dismissed = 0;

    // Strategy 1: Click all X buttons (buttons containing only SVG/icon)
    const xButtonsClicked = await this.page.evaluate(() => {
      let count = 0;
      document.querySelectorAll('button').forEach(btn => {
        const hasOnlySvg = btn.querySelector('svg') && btn.textContent?.trim() === '';
        const isXButton = btn.textContent?.trim().toLowerCase() === 'x' ||
                         btn.getAttribute('aria-label')?.toLowerCase().includes('close');
        if (hasOnlySvg || isXButton) {
          btn.click();
          count++;
        }
      });
      return count;
    });
    if (xButtonsClicked > 0) {
      strategies.push(`x-buttons:${xButtonsClicked}`);
      dismissed += xButtonsClicked;
    }
    await this.page.waitForTimeout(100);

    // Strategy 2: Click action buttons (Accept, OK, Close, Got it, etc.)
    const actionButtons = ['Accept', 'OK', 'Close', 'Got it', 'I understand', 'Agree', 'Continue', 'Confirm'];
    for (const text of actionButtons) {
      try {
        const btn = this.page.getByRole('button', { name: text, exact: false });
        if (await btn.count() > 0) {
          await btn.first().click({ timeout: 500 });
          strategies.push(`action-button:${text}`);
          dismissed++;
          await this.page.waitForTimeout(100);
        }
      } catch { /* ignore */ }
    }

    // Strategy 3: Press Escape multiple times
    for (let i = 0; i < 3; i++) {
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(50);
    }
    strategies.push('escape-key');

    // Strategy 4: Click on backdrop/overlay areas
    const backdropClicked = await this.page.evaluate(() => {
      let count = 0;
      document.querySelectorAll('[class*="overlay"], [class*="backdrop"], [class*="modal-bg"]').forEach(el => {
        const style = getComputedStyle(el);
        if (style.position === 'fixed' && style.pointerEvents !== 'none') {
          (el as HTMLElement).click();
          count++;
        }
      });
      return count;
    });
    if (backdropClicked > 0) {
      strategies.push(`backdrop:${backdropClicked}`);
    }

    return { success: true, dismissed, strategies };
  }

  /**
   * Interact with modal content - scroll within modal and find/click elements
   */
  async interactWithModal(options: {
    action: 'scroll' | 'select' | 'submit' | 'findOptions';
    scrollDirection?: 'up' | 'down';
    scrollAmount?: number;
    selectText?: string;
  }): Promise<{ success: boolean; result?: any; error?: string }> {
    if (!this.page) throw new Error('Browser not launched');

    try {
      // Find the topmost modal
      const modalInfo = await this.page.evaluate(() => {
        const modals = Array.from(document.querySelectorAll('*')).filter(el => {
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return (style.position === 'fixed' || style.position === 'absolute') &&
                 parseInt(style.zIndex) > 100 &&
                 rect.width > 200 && rect.height > 200 &&
                 (style.overflowY === 'auto' || style.overflowY === 'scroll' ||
                  el.querySelector('[style*="overflow"]'));
        });

        if (modals.length === 0) return null;

        // Sort by z-index and get topmost
        modals.sort((a, b) => {
          const zA = parseInt(getComputedStyle(a).zIndex) || 0;
          const zB = parseInt(getComputedStyle(b).zIndex) || 0;
          return zB - zA;
        });

        const modal = modals[0] as HTMLElement;
        modal.setAttribute('data-active-modal', 'true');

        // Find scrollable container within modal
        let scrollable = modal;
        const scrollableChild = modal.querySelector('[style*="overflow"], .overflow-auto, .overflow-y-auto');
        if (scrollableChild) scrollable = scrollableChild as HTMLElement;
        scrollable.setAttribute('data-scrollable', 'true');

        return {
          hasModal: true,
          scrollHeight: scrollable.scrollHeight,
          clientHeight: scrollable.clientHeight,
          scrollTop: scrollable.scrollTop,
          canScroll: scrollable.scrollHeight > scrollable.clientHeight
        };
      });

      if (!modalInfo) {
        return { success: false, error: 'No modal found' };
      }

      if (options.action === 'scroll') {
        const amount = options.scrollAmount ?? 200;
        await this.page.evaluate(({ dir, amt }) => {
          const scrollable = document.querySelector('[data-scrollable]') as HTMLElement;
          if (scrollable) {
            scrollable.scrollTop += dir === 'down' ? amt : -amt;
          }
        }, { dir: options.scrollDirection ?? 'down', amt: amount });
        return { success: true, result: { scrolled: true } };
      }

      if (options.action === 'findOptions') {
        // Find radio buttons, checkboxes, or selectable options
        const foundOptions = await this.page.evaluate(() => {
          const modal = document.querySelector('[data-active-modal]');
          if (!modal) return [];

          const options: { text: string; type: string; checked: boolean }[] = [];

          // Radio buttons and checkboxes
          modal.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(input => {
            const label = input.closest('label')?.textContent?.trim() ||
                         document.querySelector(`label[for="${input.id}"]`)?.textContent?.trim() ||
                         (input as HTMLInputElement).value;
            options.push({
              text: label || 'Unknown',
              type: (input as HTMLInputElement).type,
              checked: (input as HTMLInputElement).checked
            });
          });

          // Clickable option-like elements
          modal.querySelectorAll('[role="option"], [role="radio"], .option, [class*="option"]').forEach(el => {
            options.push({
              text: el.textContent?.trim() || 'Unknown',
              type: 'option',
              checked: el.getAttribute('aria-selected') === 'true'
            });
          });

          return options;
        });
        return { success: true, result: { options: foundOptions } };
      }

      if (options.action === 'select' && options.selectText) {
        // Click on element containing the text
        const selected = await this.page.evaluate((text) => {
          const modal = document.querySelector('[data-active-modal]');
          if (!modal) return { found: false };

          // Try radio/checkbox labels first
          const labels = modal.querySelectorAll('label');
          for (const label of labels) {
            if (label.textContent?.toLowerCase().includes(text.toLowerCase())) {
              label.click();
              return { found: true, clicked: label.textContent?.trim() };
            }
          }

          // Try any clickable element with the text
          const allElements = modal.querySelectorAll('*');
          for (const el of allElements) {
            if (el.textContent?.toLowerCase().includes(text.toLowerCase()) &&
                el.children.length === 0) {
              (el as HTMLElement).click();
              return { found: true, clicked: el.textContent?.trim() };
            }
          }

          return { found: false };
        }, options.selectText);

        return { success: selected.found, result: selected };
      }

      if (options.action === 'submit') {
        // Find and click submit button
        const submitted = await this.page.evaluate(() => {
          const modal = document.querySelector('[data-active-modal]');
          if (!modal) return false;

          const submitBtn = modal.querySelector('button[type="submit"], input[type="submit"], button:has-text("Submit"), button:has-text("Confirm"), button:has-text("Continue")') as HTMLElement;
          if (submitBtn) {
            submitBtn.click();
            return true;
          }

          // Fallback: click any primary-looking button
          const buttons = modal.querySelectorAll('button');
          for (const btn of buttons) {
            const style = getComputedStyle(btn);
            if (style.backgroundColor.includes('rgb(34, 197, 94)') || // green
                btn.className.includes('primary') ||
                btn.className.includes('submit')) {
              btn.click();
              return true;
            }
          }
          return false;
        });

        return { success: submitted, result: { submitted } };
      }

      return { success: false, error: 'Unknown action' };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ============================================================================
  // HIGH-LEVEL AI TOOLS
  // ============================================================================

  /**
   * Get a complete digest of the current page state in one call.
   * Designed to give an LLM everything it needs to understand the page.
   */
  async pageDigest(): Promise<{
    url: string;
    title: string;
    summary: string;
    forms: { id: string; fields: { name: string; type: string; value: string; required: boolean }[]; submitText: string | null }[];
    blockers: { type: string; text: string; dismissable: boolean }[];
    actions: { text: string; type: string; priority: 'high' | 'medium' | 'low' }[];
    hiddenSecrets: string[];
    errors: string[];
  }> {
    if (!this.page) throw new Error('Browser not launched');

    const digest = await this.page.evaluate(() => {
      const result = {
        url: window.location.href,
        title: document.title,
        summary: '',
        forms: [] as any[],
        blockers: [] as any[],
        actions: [] as any[],
        hiddenSecrets: [] as string[],
        errors: [] as string[],
      };

      // Generate summary from main content
      const mainContent = document.querySelector('main, article, [role="main"], .content, #content');
      const bodyText = (mainContent || document.body).innerText.slice(0, 500);
      result.summary = bodyText.replace(/\s+/g, ' ').trim();

      // Find all forms
      document.querySelectorAll('form, [role="form"]').forEach((form, idx) => {
        const fields: any[] = [];
        form.querySelectorAll('input, select, textarea').forEach(input => {
          const inp = input as HTMLInputElement;
          fields.push({
            name: inp.name || inp.placeholder || inp.getAttribute('aria-label') || `field-${fields.length}`,
            type: inp.type || inp.tagName.toLowerCase(),
            value: inp.value || '',
            required: inp.required || inp.getAttribute('aria-required') === 'true',
          });
        });
        const submitBtn = form.querySelector('button[type="submit"], input[type="submit"], button');
        result.forms.push({
          id: (form as HTMLElement).id || `form-${idx}`,
          fields,
          submitText: submitBtn?.textContent?.trim() || null,
        });
      });

      // Find blockers (modals, popups, overlays)
      document.querySelectorAll('*').forEach(el => {
        const style = getComputedStyle(el);
        if ((style.position === 'fixed' || style.position === 'absolute') &&
            parseInt(style.zIndex) > 100) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 150 && rect.height > 100) {
            const text = el.textContent?.slice(0, 100)?.trim() || '';
            const hasClose = !!el.querySelector('[aria-label*="close" i], button:has(svg), .close');
            result.blockers.push({
              type: text.toLowerCase().includes('cookie') ? 'cookie-consent' :
                    text.toLowerCase().includes('newsletter') ? 'newsletter' :
                    text.toLowerCase().includes('alert') ? 'alert' : 'modal',
              text,
              dismissable: hasClose,
            });
          }
        }
      });

      // Find actionable items (prioritized)
      const actionSelectors = [
        { sel: 'button[type="submit"], input[type="submit"]', type: 'submit', priority: 'high' as const },
        { sel: 'a[href]:not([href^="#"]):not([href^="javascript"])', type: 'link', priority: 'medium' as const },
        { sel: 'button:not([type="submit"])', type: 'button', priority: 'medium' as const },
        { sel: 'input[type="text"], input[type="email"], input[type="password"], textarea', type: 'input', priority: 'high' as const },
        { sel: 'select', type: 'select', priority: 'medium' as const },
        { sel: '[role="button"], [onclick]', type: 'clickable', priority: 'low' as const },
      ];

      const seenTexts = new Set<string>();
      for (const { sel, type, priority } of actionSelectors) {
        document.querySelectorAll(sel).forEach(el => {
          const text = el.textContent?.trim().slice(0, 50) ||
                      (el as HTMLInputElement).placeholder ||
                      el.getAttribute('aria-label') || '';
          if (text && !seenTexts.has(text) && result.actions.length < 20) {
            seenTexts.add(text);
            result.actions.push({ text, type, priority });
          }
        });
      }

      // Find hidden secrets (codes, tokens in attributes/comments)
      const html = document.documentElement.outerHTML;
      // Look for 6-char alphanumeric codes
      const codeMatches = html.match(/[A-Z0-9]{6}/g) || [];
      result.hiddenSecrets = [...new Set(codeMatches)].slice(0, 5);

      // Find error messages
      document.querySelectorAll('[class*="error"], [class*="alert-danger"], [role="alert"]').forEach(el => {
        const text = el.textContent?.trim();
        if (text && text.length < 200) {
          result.errors.push(text);
        }
      });

      return result;
    });

    return digest;
  }

  /**
   * Intent-based interaction - describe what you want to do and the tool figures out how.
   * Examples: "submit the form", "select the correct option", "dismiss all popups"
   */
  async smartInteract(intent: string): Promise<{
    success: boolean;
    actions: string[];
    result?: any;
    error?: string;
  }> {
    if (!this.page) throw new Error('Browser not launched');

    const actions: string[] = [];
    const intentLower = intent.toLowerCase();

    try {
      // Dismiss popups intent
      if (intentLower.includes('dismiss') || intentLower.includes('close popup') || intentLower.includes('clear')) {
        const dismissed = await this.dismissAllPopups();
        actions.push(`Dismissed ${dismissed.dismissed} popups using: ${dismissed.strategies.join(', ')}`);
        return { success: true, actions, result: dismissed };
      }

      // Submit form intent
      if (intentLower.includes('submit')) {
        // Find the form and submit button
        const submitted = await this.page.evaluate(() => {
          // Try submit buttons
          const submitBtns = document.querySelectorAll('button[type="submit"], input[type="submit"]');
          for (const btn of submitBtns) {
            if ((btn as HTMLElement).offsetParent !== null) { // visible
              (btn as HTMLElement).click();
              return { clicked: btn.textContent?.trim() || 'submit' };
            }
          }
          // Try buttons with submit-like text
          const buttons = document.querySelectorAll('button');
          for (const btn of buttons) {
            const text = btn.textContent?.toLowerCase() || '';
            if (text.includes('submit') || text.includes('send') || text.includes('confirm') || text.includes('continue')) {
              btn.click();
              return { clicked: btn.textContent?.trim() };
            }
          }
          return null;
        });

        if (submitted) {
          actions.push(`Clicked submit button: "${submitted.clicked}"`);
          return { success: true, actions, result: submitted };
        }
        return { success: false, actions, error: 'No submit button found' };
      }

      // Select option intent
      if (intentLower.includes('select')) {
        // Extract what to select from intent
        const selectMatch = intent.match(/select\s+(?:the\s+)?(?:option\s+)?["']?([^"']+)["']?/i);
        const target = selectMatch?.[1] || 'correct';

        const selected = await this.findSemantic({ description: target, type: 'selectable' });
        if (selected.matches.length > 0) {
          const best = selected.matches[0];
          await this.page.evaluate((text) => {
            const els = document.querySelectorAll('*');
            for (const el of els) {
              if (el.textContent?.includes(text)) {
                (el as HTMLElement).click();
                return;
              }
            }
          }, best.text);
          actions.push(`Selected: "${best.text}" (confidence: ${best.confidence})`);
          return { success: true, actions, result: { selected: best.text } };
        }
        return { success: false, actions, error: 'No matching option found' };
      }

      // Fill form intent
      if (intentLower.includes('fill') || intentLower.includes('enter') || intentLower.includes('type')) {
        // Extract field and value from intent
        const fillMatch = intent.match(/(?:fill|enter|type)\s+["']?([^"']+)["']?\s+(?:in|into|with)\s+["']?([^"']+)["']?/i) ||
                         intent.match(/(?:fill|enter|type)\s+["']?([^"']+)["']?/i);

        if (fillMatch) {
          const value = fillMatch[1];
          const fieldHint = fillMatch[2] || 'input';

          const filled = await this.page.evaluate(({ val, hint }) => {
            const inputs = document.querySelectorAll('input, textarea');
            for (const input of inputs) {
              const inp = input as HTMLInputElement;
              const label = inp.placeholder || inp.name || inp.getAttribute('aria-label') || '';
              if (label.toLowerCase().includes(hint.toLowerCase()) || hint === 'input') {
                inp.value = val;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                return { filled: label || 'input', value: val };
              }
            }
            return null;
          }, { val: value, hint: fieldHint });

          if (filled) {
            actions.push(`Filled "${filled.filled}" with "${filled.value}"`);
            return { success: true, actions, result: filled };
          }
        }
        return { success: false, actions, error: 'Could not parse fill intent or find field' };
      }

      // Click intent
      if (intentLower.includes('click')) {
        const clickMatch = intent.match(/click\s+(?:on\s+)?(?:the\s+)?["']?([^"']+)["']?/i);
        const target = clickMatch?.[1] || intent.replace(/click/i, '').trim();

        const result = await this.forceClick({ text: target });
        if (result.success) {
          actions.push(`Clicked: "${result.clicked}"`);
          return { success: true, actions, result };
        }
        return { success: false, actions, error: `Could not click: ${target}` };
      }

      // Scroll intent
      if (intentLower.includes('scroll')) {
        const direction = intentLower.includes('up') ? 'up' : 'down';
        await this.scroll({ direction, amount: 400 });
        actions.push(`Scrolled ${direction}`);
        return { success: true, actions };
      }

      return { success: false, actions, error: `Unknown intent: ${intent}` };

    } catch (err) {
      return { success: false, actions, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Find elements by semantic description rather than exact text.
   * Uses heuristics to find the most likely match.
   */
  async findSemantic(options: {
    description: string;
    type?: 'button' | 'link' | 'input' | 'selectable' | 'any';
    limit?: number;
  }): Promise<{
    matches: { text: string; type: string; confidence: number; selector: string }[];
  }> {
    if (!this.page) throw new Error('Browser not launched');

    const { description, type = 'any', limit = 5 } = options;

    const matches = await this.page.evaluate(({ desc, elemType, maxResults }) => {
      const descLower = desc.toLowerCase();
      const keywords = descLower.split(/\s+/).filter(w => w.length > 2);

      const results: { text: string; type: string; confidence: number; selector: string }[] = [];

      // Determine selectors based on type
      let selectors: string;
      switch (elemType) {
        case 'button':
          selectors = 'button, [role="button"], input[type="submit"], input[type="button"]';
          break;
        case 'link':
          selectors = 'a[href]';
          break;
        case 'input':
          selectors = 'input, textarea, select';
          break;
        case 'selectable':
          selectors = 'input[type="radio"], input[type="checkbox"], [role="option"], [role="radio"], label, option';
          break;
        default:
          selectors = 'button, a, input, label, [role="button"], [role="link"], [role="option"], [onclick]';
      }

      document.querySelectorAll(selectors).forEach((el, idx) => {
        const text = el.textContent?.trim() ||
                    (el as HTMLInputElement).value ||
                    el.getAttribute('aria-label') ||
                    el.getAttribute('title') || '';

        if (!text || text.length > 200) return;

        const textLower = text.toLowerCase();

        // Calculate confidence score
        let confidence = 0;

        // Exact match
        if (textLower === descLower) {
          confidence = 1.0;
        }
        // Contains full description
        else if (textLower.includes(descLower)) {
          confidence = 0.9;
        }
        // Keyword matching
        else {
          const matchedKeywords = keywords.filter(kw => textLower.includes(kw));
          confidence = matchedKeywords.length / keywords.length * 0.7;
        }

        // Boost for "correct", "right", "yes", "confirm" if looking for correct option
        if (descLower.includes('correct') || descLower.includes('right')) {
          if (textLower.includes('correct') || textLower.includes('right') ||
              textLower.includes('yes') || textLower.includes('true')) {
            confidence += 0.2;
          }
        }

        // Boost for primary/prominent styling
        const style = getComputedStyle(el);
        if (style.backgroundColor.includes('rgb(34, 197, 94)') || // green
            style.backgroundColor.includes('rgb(59, 130, 246)') || // blue
            el.className.includes('primary') ||
            el.className.includes('correct')) {
          confidence += 0.1;
        }

        // Penalize if looks like a decoy (too many similar buttons)
        const siblings = el.parentElement?.querySelectorAll(el.tagName) || [];
        if (siblings.length > 5) {
          confidence -= 0.1;
        }

        if (confidence > 0.1) {
          // Generate a simple selector
          let selector = el.tagName.toLowerCase();
          if ((el as HTMLElement).id) {
            selector = `#${(el as HTMLElement).id}`;
          } else if (el.className) {
            selector = `${el.tagName.toLowerCase()}.${el.className.toString().split(' ')[0]}`;
          }

          results.push({
            text: text.slice(0, 100),
            type: el.tagName.toLowerCase(),
            confidence: Math.min(confidence, 1),
            selector: `[data-semantic-idx="${idx}"]`,
          });

          // Mark for later reference
          (el as HTMLElement).setAttribute('data-semantic-idx', String(idx));
        }
      });

      // Sort by confidence and return top matches
      return results
        .sort((a, b) => b.confidence - a.confidence)
        .slice(0, maxResults);

    }, { desc: description, elemType: type, maxResults: limit });

    return { matches };
  }

  async close(): Promise<void> {
    await this.context?.close();
    await this.browser?.close();
    this.page = null;
    this.context = null;
    this.browser = null;
  }
}
