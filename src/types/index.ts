// Core reference system
export type ElementRef = `@e${number}`;

export interface PageContext {
  sessionId: string;
  pageId: number;       // increments on navigation
  mutationEpoch: number; // increments on DOM change
  url: string;
  title: string;
}

export interface RefStatus {
  ref: ElementRef;
  validSinceEpoch: number;
  status: 'stable' | 'moved' | 'modified' | 'removed' | 'stale';
  likelySameAs?: ElementRef; // if moved/modified, best guess at new ref
}

// Layer types
export type LayerType = 'semantic' | 'spatial' | 'dom' | 'interactive';

export interface SemanticLayer {
  role: string;
  name: string | null;
  description: string | null;
  state: string[]; // 'enabled', 'disabled', 'focused', 'checked', 'expanded', etc.
  value: string | null;
  level?: number; // for headings
  /** For links: the destination URL */
  href?: string;
  /** True if this is a custom web component (tag contains hyphen) */
  isCustomElement?: boolean;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpatialLayer {
  bbox: BoundingBox;
  inViewport: boolean;
  occludedBy: ElementRef | null;
  zLayer: number;
  stackingContext: ElementRef | null;
  spatialRelations?: {
    above: ElementRef[];
    below: ElementRef[];
    leftOf: ElementRef[];
    rightOf: ElementRef[];
    inside: ElementRef | null;
    contains: ElementRef[];
    overlaps: ElementRef[];
  };
}

export interface DomLayer {
  tag: string;
  selector: string;       // unique CSS selector
  xpath: string;
  attributes: Record<string, string>;
  depth: number;          // nesting level
  textContent?: string;   // direct text content (truncated)
  innerHTML?: string;     // only if explicitly requested
}

export interface InteractiveLayer {
  actions: ActionType[];
  handlers: string[];     // event types with handlers
  formContext: {
    formRef: ElementRef;
    fieldType: string;
    required: boolean;
    validation?: string;
    /** Internal: selector to resolve formRef (not included in final output) */
    _formSelector?: string;
  } | null;
  ariaControls?: ElementRef;
  ariaDescribedBy?: ElementRef;
}

export type ActionType =
  | 'click'
  | 'dblclick'
  | 'type'
  | 'clear'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'focus'
  | 'blur'
  | 'scroll'
  | 'scrollIntoView'
  | 'hover'
  | 'drag';

// Element with all layers
export interface BrowserElement {
  ref: ElementRef;
  refStatus: RefStatus;
  layers: {
    semantic?: SemanticLayer;
    spatial?: SpatialLayer;
    dom?: DomLayer;
    interactive?: InteractiveLayer;
  };
}

// Change tracking
export interface ElementChange {
  type: 'added' | 'removed' | 'modified';
  ref: ElementRef;
  element?: BrowserElement;
  changes?: {
    semantic?: {
      before: Partial<SemanticLayer>;
      after: Partial<SemanticLayer>;
    };
    spatial?: {
      before: Partial<SpatialLayer>;
      after: Partial<SpatialLayer>;
    };
    moved?: boolean;
    visibilityChanged?: 'appeared' | 'disappeared';
  };
}

export interface SnapshotDiff {
  added: ElementChange[];
  removed: ElementChange[];
  modified: ElementChange[];
  summary: {
    addedCount: number;
    removedCount: number;
    modifiedCount: number;
    significantChanges: string[];
  };
}

// Snapshot response
export interface SnapshotResponse {
  context: PageContext;
  elements: BrowserElement[];
  pagination?: {
    returned: number;
    totalAvailable: number;
    hasMore: boolean;
    continueToken: string | null;
  };
  budgetUsed: {
    elements: number;
    tokensEstimate: number;
  };
  /** Diff against previous snapshot (if trackChanges was true) */
  diff?: SnapshotDiff;
}

// Action results
export interface ChangeSignificance {
  level: 'none' | 'minor' | 'major' | 'navigation';
  hint?: string; // 'modal_opened', 'form_submitted', 'list_updated', etc.
  newInteractiveCount: number;
  removedCount: number;
  modifiedRefs: ElementRef[];
}

export interface ScreenshotSuggestion {
  reason: string;
  priority: 'low' | 'medium' | 'high';
  region?: 'viewport' | 'full' | 'element';
  elementRef?: ElementRef;
  description: string;
}

export interface ActionResult {
  success: boolean;
  error?: string;
  settled: boolean;
  settleHint?: 'wait_for_network' | 'wait_for_animation' | `wait_for_selector:${string}`;
  changes: ChangeSignificance;
  recommendResnapshot: boolean;
  /** Suggestion to take a screenshot if action failed or result unclear */
  screenshotSuggestion?: ScreenshotSuggestion;
}

// Tool parameters
export interface SnapshotParams {
  layers?: LayerType[];
  filter?: {
    viewportOnly?: boolean;
    interactiveOnly?: boolean;
    selector?: string;
    nearRef?: ElementRef;
    searchText?: string;
    roles?: string[];
  };
  budget?: {
    maxElements?: number;
    maxTokensEstimate?: number;
    overflowStrategy?: 'paginate' | 'truncate' | 'summarize';
  };
  /** Compute spatial relations between elements (above, below, overlaps, etc). Expensive for many elements. */
  includeSpatialRelations?: boolean;
  /** Track changes and return diff against previous snapshot */
  trackChanges?: boolean;
  continueToken?: string;
}

export interface FindParams {
  byRole?: string;
  byText?: string;
  bySelector?: string;
  near?: ElementRef;
  visibleOnly?: boolean;
  limit?: number;
}

export interface ActParams {
  ref: ElementRef;
  action: ActionType;
  value?: string;
  options?: {
    delay?: number;       // for typing
    button?: 'left' | 'right' | 'middle';
    modifiers?: ('Alt' | 'Control' | 'Meta' | 'Shift')[];
    force?: boolean;      // bypass actionability checks
  };
}

export interface ExtractParams {
  refs?: ElementRef[];
  selector?: string;
  format?: 'text' | 'html' | 'structured';
  includeChildren?: boolean;
}

export interface WaitParams {
  for: 'mutation' | 'network_idle' | 'selector' | 'timeout';
  selector?: string;
  timeout?: number;
}

export interface ScreenshotParams {
  region?: 'viewport' | 'full' | 'element';
  ref?: ElementRef;
  format?: 'png' | 'jpeg';
  quality?: number;
}
