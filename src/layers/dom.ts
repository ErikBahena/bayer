import type { ElementHandle } from 'playwright';
import type { DomLayer } from '../types';

export async function extractDomLayer(
  handle: ElementHandle,
  options?: { includeInnerHtml?: boolean }
): Promise<DomLayer> {
  return await handle.evaluate(
    (el: Element, opts) => {
      const tag = el.tagName.toLowerCase();

      // Build unique CSS selector
      function getUniqueSelector(element: Element): string {
        // If element has an ID, use it
        if (element.id) {
          return `#${CSS.escape(element.id)}`;
        }

        // Try to build a unique selector
        const parts: string[] = [];
        let current: Element | null = element;

        while (current && current !== document.documentElement) {
          let selector = current.tagName.toLowerCase();

          // Add classes that are likely meaningful (not utility classes)
          const classes = Array.from(current.classList).filter(
            (c) =>
              !c.match(/^(w-|h-|p-|m-|flex|grid|text-|bg-|border-)/) && // filter tailwind
              c.length < 30
          );

          if (classes.length > 0 && classes.length <= 3) {
            selector += '.' + classes.map((c) => CSS.escape(c)).join('.');
          }

          // Add nth-child if needed for uniqueness
          const parentEl: Element | null = current.parentElement;
          if (parentEl) {
            const currentTag = current.tagName;
            const siblings = Array.from(parentEl.children).filter(
              (s): s is Element => s.tagName === currentTag
            );
            if (siblings.length > 1) {
              const index = siblings.indexOf(current) + 1;
              selector += `:nth-of-type(${index})`;
            }
          }

          parts.unshift(selector);

          // Check if current path is unique
          const testSelector = parts.join(' > ');
          try {
            if (document.querySelectorAll(testSelector).length === 1) {
              return testSelector;
            }
          } catch {
            // Invalid selector, continue building
          }

          current = parentEl;
        }

        return parts.join(' > ');
      }

      // Build XPath
      function getXPath(element: Element): string {
        const parts: string[] = [];
        let current: Element | null = element;

        while (current && current.nodeType === Node.ELEMENT_NODE) {
          let index = 1;
          let sibling: Element | null = current.previousElementSibling;

          while (sibling) {
            if (sibling.tagName === current.tagName) {
              index++;
            }
            sibling = sibling.previousElementSibling;
          }

          const tagName = current.tagName.toLowerCase();
          parts.unshift(`${tagName}[${index}]`);
          current = current.parentElement;
        }

        return '/' + parts.join('/');
      }

      // Get attributes (filtered)
      const EXCLUDED_ATTRS = ['style', 'class', 'id']; // class/id already in selector
      const attributes: Record<string, string> = {};

      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        if (attr && !EXCLUDED_ATTRS.includes(attr.name)) {
          let value = attr.value;
          // Truncate long values
          if (value.length > 100) {
            value = value.substring(0, 100) + '...';
          }
          attributes[attr.name] = value;
        }
      }

      // Add class as a separate clean list
      if (el.classList.length > 0) {
        attributes['class'] = Array.from(el.classList).join(' ');
      }

      // Calculate depth
      let depth = 0;
      let depthParent: Element | null = el.parentElement;
      while (depthParent) {
        depth++;
        depthParent = depthParent.parentElement;
      }

      // Get direct text content (not from children)
      let textContent: string | undefined;
      const directText = Array.from(el.childNodes)
        .filter((n): n is ChildNode => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim())
        .filter(Boolean)
        .join(' ');

      if (directText) {
        textContent = directText.length > 200 ? directText.substring(0, 200) + '...' : directText;
      }

      const result: {
        tag: string;
        selector: string;
        xpath: string;
        attributes: Record<string, string>;
        depth: number;
        textContent?: string;
        innerHTML?: string;
      } = {
        tag,
        selector: getUniqueSelector(el),
        xpath: getXPath(el),
        attributes,
        depth,
        textContent,
      };

      // Optionally include innerHTML
      if (opts?.includeInnerHtml) {
        const html = el.innerHTML;
        result.innerHTML = html.length > 500 ? html.substring(0, 500) + '...' : html;
      }

      return result;
    },
    { includeInnerHtml: options?.includeInnerHtml }
  );
}
