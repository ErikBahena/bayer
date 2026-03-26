import type { ElementHandle } from 'playwright';
import type { InteractiveLayer, ActionType, ElementRef } from '../types';

export async function extractInteractiveLayer(handle: ElementHandle): Promise<InteractiveLayer> {
  return await handle.evaluate((el: Element) => {
    const tag = el.tagName.toLowerCase();
    const htmlEl = el as HTMLElement;

    // Determine possible actions
    const actions: ActionType[] = [];

    // All visible elements can theoretically be clicked
    const isVisible = htmlEl.offsetParent !== null || getComputedStyle(el).position === 'fixed';

    if (isVisible) {
      actions.push('click');
      actions.push('hover');

      // Check for double-click handlers or contenteditable
      if (htmlEl.ondblclick || el.getAttribute('data-dblclick')) {
        actions.push('dblclick');
      }
    }

    // Type action for inputs
    if (
      tag === 'input' ||
      tag === 'textarea' ||
      el.getAttribute('contenteditable') === 'true'
    ) {
      const inputType = (el as HTMLInputElement).type;
      if (!['checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset'].includes(inputType)) {
        actions.push('type');
        actions.push('clear');
      }
    }

    // Focus/blur for focusable elements
    if (
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      tag === 'button' ||
      tag === 'a' ||
      htmlEl.tabIndex >= 0
    ) {
      actions.push('focus');
      actions.push('blur');
    }

    // Select for dropdowns
    if (tag === 'select') {
      actions.push('select');
    }

    // Check/uncheck for checkboxes and radios
    if (tag === 'input') {
      const inputType = (el as HTMLInputElement).type;
      if (inputType === 'checkbox') {
        actions.push('check');
        actions.push('uncheck');
      } else if (inputType === 'radio') {
        actions.push('check');
      }
    }

    // Scroll if scrollable
    const style = getComputedStyle(el);
    const isScrollable =
      (style.overflow === 'auto' ||
        style.overflow === 'scroll' ||
        style.overflowY === 'auto' ||
        style.overflowY === 'scroll') &&
      (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);

    if (isScrollable) {
      actions.push('scroll');
    }

    // Always can scroll into view
    actions.push('scrollIntoView');

    // Check for drag handlers
    if (htmlEl.draggable || el.getAttribute('draggable') === 'true') {
      actions.push('drag');
    }

    // Detect event handlers
    const handlers: string[] = [];
    const eventTypes = [
      'click',
      'dblclick',
      'mousedown',
      'mouseup',
      'mouseenter',
      'mouseleave',
      'focus',
      'blur',
      'input',
      'change',
      'submit',
      'keydown',
      'keyup',
      'keypress',
      'touchstart',
      'touchend',
      'drag',
      'drop',
    ];

    for (const eventType of eventTypes) {
      // Check inline handlers
      const handlerAttr = `on${eventType}`;
      if ((htmlEl as any)[handlerAttr]) {
        handlers.push(eventType);
      }
    }

    // Note: We can't easily detect addEventListener handlers from the outside
    // But we can infer from attributes and behavior

    // Check for data attributes that suggest interactivity
    const dataAttrs = Array.from(el.attributes)
      .filter((a) => a.name.startsWith('data-'))
      .map((a) => a.name);

    const interactivityHints = ['action', 'click', 'toggle', 'dismiss', 'target'];
    if (dataAttrs.some((a) => interactivityHints.some((h) => a.includes(h)))) {
      if (!handlers.includes('click')) {
        handlers.push('click');
      }
    }

    // Form context
    let formContext: InteractiveLayer['formContext'] = null;
    const formEl = (el as HTMLInputElement).form;

    if (formEl && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
      // Build a selector for the form so it can be resolved to a ref later
      let formSelector = 'form';
      if (formEl.id) {
        formSelector = `#${CSS.escape(formEl.id)}`;
      } else if (formEl.name) {
        formSelector = `form[name="${CSS.escape(formEl.name)}"]`;
      } else {
        // Build a path-based selector
        const forms = Array.from(document.querySelectorAll('form'));
        const formIndex = forms.indexOf(formEl);
        if (formIndex >= 0) {
          formSelector = `form:nth-of-type(${formIndex + 1})`;
        }
      }

      formContext = {
        formRef: '@e0' as ElementRef, // placeholder - will be resolved by controller
        fieldType: tag === 'input' ? (el as HTMLInputElement).type : tag,
        required: htmlEl.hasAttribute('required'),
        validation: undefined,
        _formSelector: formSelector,
      };

      // Check for validation
      const pattern = el.getAttribute('pattern');
      const minLength = el.getAttribute('minlength');
      const maxLength = el.getAttribute('maxlength');

      if (pattern || minLength || maxLength) {
        const validationParts: string[] = [];
        if (pattern) validationParts.push(`pattern:${pattern}`);
        if (minLength) validationParts.push(`min:${minLength}`);
        if (maxLength) validationParts.push(`max:${maxLength}`);
        formContext.validation = validationParts.join(', ');
      }
    }

    // ARIA relationships
    const ariaControls = el.getAttribute('aria-controls');
    const ariaDescribedBy = el.getAttribute('aria-describedby');

    return {
      actions,
      handlers,
      formContext,
      ariaControls: ariaControls as ElementRef | undefined,
      ariaDescribedBy: ariaDescribedBy as ElementRef | undefined,
    };
  });
}

// Determine if an element is "interesting" for AI purposes
export async function isInterestingElement(handle: ElementHandle): Promise<boolean> {
  return await handle.evaluate((el: Element) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    const htmlEl = el as HTMLElement;

    // Always interesting: interactive elements
    const INTERACTIVE_TAGS = [
      'a',
      'button',
      'input',
      'select',
      'textarea',
      'details',
      'summary',
      'video',
      'audio',
    ];

    if (INTERACTIVE_TAGS.includes(tag)) {
      return true;
    }

    // Always interesting: custom web components (tag contains hyphen)
    // These are often interactive (ytd-video-renderer, paper-button, etc.)
    if (tag.includes('-')) {
      // Only if it has some content or is clickable
      const hasContent = el.children.length > 0 || (el.textContent?.trim().length || 0) > 0;
      const isClickable = htmlEl.onclick || htmlEl.tabIndex >= 0;
      if (hasContent || isClickable) {
        return true;
      }
    }

    // Always interesting: elements with certain roles
    const INTERACTIVE_ROLES = [
      'button',
      'link',
      'checkbox',
      'radio',
      'textbox',
      'combobox',
      'listbox',
      'menu',
      'menuitem',
      'tab',
      'tabpanel',
      'dialog',
      'alertdialog',
      'slider',
      'spinbutton',
      'switch',
      'searchbox',
      'option',
      'treeitem',
      'gridcell',
    ];

    if (role && INTERACTIVE_ROLES.includes(role)) {
      return true;
    }

    // Interesting: focusable elements
    if (htmlEl.tabIndex >= 0) {
      return true;
    }

    // Interesting: elements with click handlers (inline)
    if (htmlEl.onclick) {
      return true;
    }

    // Interesting: elements with meaningful navigation hrefs
    const href = el.getAttribute('href');
    if (href) {
      // Skip anchors and javascript: hrefs
      if (!href.startsWith('#') && !href.startsWith('javascript:')) {
        return true;
      }
    }

    // Interesting: elements with IDs/classes suggesting interactivity
    const id = el.id?.toLowerCase() || '';
    const className = el.className?.toString().toLowerCase() || '';
    const interactivePatterns = [
      'video', 'title', 'thumbnail', 'card', 'item', 'result',
      'btn', 'button', 'link', 'menu', 'nav', 'search', 'play',
      'submit', 'action', 'click', 'toggle', 'expand', 'collapse'
    ];
    if (interactivePatterns.some(p => id.includes(p) || className.includes(p))) {
      return true;
    }

    // Interesting: semantic elements
    const SEMANTIC_TAGS = [
      'main',
      'nav',
      'header',
      'footer',
      'article',
      'section',
      'aside',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'form',
      'table',
      'img',
      'figure',
      'figcaption',
    ];

    if (SEMANTIC_TAGS.includes(tag)) {
      return true;
    }

    // Interesting: elements with meaningful text content (but not too much)
    const text = el.textContent?.trim() || '';
    if (text.length > 0 && text.length < 100) {
      // Only if this element is the primary text container
      const childText = Array.from(el.children)
        .map((c) => c.textContent?.trim() || '')
        .join('');
      const directText = text.replace(childText, '').trim();
      if (directText.length > 0) {
        return true;
      }
    }

    return false;
  });
}
