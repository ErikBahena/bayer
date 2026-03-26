import type { Page, ElementHandle } from 'playwright';
import type { SemanticLayer } from '../types';

// Maps HTML elements to their implicit ARIA roles
const IMPLICIT_ROLES: Record<string, string> = {
  a: 'link',
  article: 'article',
  aside: 'complementary',
  button: 'button',
  details: 'group',
  dialog: 'dialog',
  form: 'form',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  header: 'banner',
  footer: 'contentinfo',
  img: 'img',
  input: 'textbox', // simplified, actual depends on type
  li: 'listitem',
  main: 'main',
  nav: 'navigation',
  ol: 'list',
  option: 'option',
  progress: 'progressbar',
  section: 'region',
  select: 'combobox',
  table: 'table',
  tbody: 'rowgroup',
  td: 'cell',
  textarea: 'textbox',
  th: 'columnheader',
  thead: 'rowgroup',
  tr: 'row',
  ul: 'list',
};

const INPUT_TYPE_ROLES: Record<string, string> = {
  button: 'button',
  checkbox: 'checkbox',
  email: 'textbox',
  image: 'button',
  number: 'spinbutton',
  password: 'textbox',
  radio: 'radio',
  range: 'slider',
  reset: 'button',
  search: 'searchbox',
  submit: 'button',
  tel: 'textbox',
  text: 'textbox',
  url: 'textbox',
};

export async function extractSemanticLayer(
  handle: ElementHandle
): Promise<SemanticLayer> {
  return await handle.evaluate((el: Element) => {
    const htmlEl = el as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // Get role
    let role = el.getAttribute('role');
    if (!role) {
      // Check implicit roles
      const implicitRoles: Record<string, string> = {
        a: 'link',
        article: 'article',
        aside: 'complementary',
        button: 'button',
        details: 'group',
        dialog: 'dialog',
        form: 'form',
        h1: 'heading',
        h2: 'heading',
        h3: 'heading',
        h4: 'heading',
        h5: 'heading',
        h6: 'heading',
        header: 'banner',
        footer: 'contentinfo',
        img: 'img',
        input: 'textbox',
        li: 'listitem',
        main: 'main',
        nav: 'navigation',
        ol: 'list',
        option: 'option',
        progress: 'progressbar',
        section: 'region',
        select: 'combobox',
        table: 'table',
        tbody: 'rowgroup',
        td: 'cell',
        textarea: 'textbox',
        th: 'columnheader',
        thead: 'rowgroup',
        tr: 'row',
        ul: 'list',
      };

      role = implicitRoles[tag] || 'generic';

      // Refine input role based on type
      if (tag === 'input') {
        const inputType = (el as HTMLInputElement).type || 'text';
        const inputRoles: Record<string, string> = {
          button: 'button',
          checkbox: 'checkbox',
          email: 'textbox',
          image: 'button',
          number: 'spinbutton',
          password: 'textbox',
          radio: 'radio',
          range: 'slider',
          reset: 'button',
          search: 'searchbox',
          submit: 'button',
          tel: 'textbox',
          text: 'textbox',
          url: 'textbox',
        };
        role = inputRoles[inputType] || 'textbox';
      }
    }

    // Get accessible name
    let name: string | null = null;

    // Check aria-label first
    name = el.getAttribute('aria-label');

    // Then aria-labelledby
    if (!name) {
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl) {
          name = labelEl.textContent?.trim() || null;
        }
      }
    }

    // For inputs, check associated label
    if (!name && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
      const inputEl = el as HTMLInputElement;
      const firstLabel = inputEl.labels?.[0];
      if (firstLabel) {
        name = firstLabel.textContent?.trim() || null;
      }
      // Also check placeholder
      if (!name && inputEl.placeholder) {
        name = inputEl.placeholder;
      }
    }

    // For images, check alt text
    if (!name && tag === 'img') {
      name = (el as HTMLImageElement).alt || null;
    }

    // For buttons/links, use text content
    if (!name && (role === 'button' || role === 'link')) {
      name = el.textContent?.trim() || null;
      if (name && name.length > 100) {
        name = name.substring(0, 100) + '...';
      }
    }

    // Get description
    let description: string | null = null;
    const describedBy = el.getAttribute('aria-describedby');
    if (describedBy) {
      const descEl = document.getElementById(describedBy);
      if (descEl) {
        description = descEl.textContent?.trim() || null;
      }
    }

    // Get state
    const state: string[] = [];

    // Disabled state
    if (htmlEl.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
      state.push('disabled');
    } else {
      state.push('enabled');
    }

    // Focus state
    if (document.activeElement === el) {
      state.push('focused');
    }

    // Checked state (for checkboxes, radios)
    const ariaChecked = el.getAttribute('aria-checked');
    if (ariaChecked === 'true' || (el as HTMLInputElement).checked) {
      state.push('checked');
    } else if (ariaChecked === 'false') {
      state.push('unchecked');
    } else if (ariaChecked === 'mixed') {
      state.push('mixed');
    }

    // Expanded state
    const ariaExpanded = el.getAttribute('aria-expanded');
    if (ariaExpanded === 'true') {
      state.push('expanded');
    } else if (ariaExpanded === 'false') {
      state.push('collapsed');
    }

    // Selected state
    if (el.getAttribute('aria-selected') === 'true' || (el as HTMLOptionElement).selected) {
      state.push('selected');
    }

    // Required state
    if (htmlEl.hasAttribute('required') || el.getAttribute('aria-required') === 'true') {
      state.push('required');
    }

    // Hidden state
    if (el.getAttribute('aria-hidden') === 'true') {
      state.push('hidden');
    }

    // Pressed state (for toggle buttons)
    const ariaPressed = el.getAttribute('aria-pressed');
    if (ariaPressed === 'true') {
      state.push('pressed');
    }

    // Get value
    let value: string | null = null;
    if (tag === 'input' || tag === 'textarea') {
      value = (el as HTMLInputElement).value || null;
      // Mask passwords
      if ((el as HTMLInputElement).type === 'password' && value) {
        value = '••••••••';
      }
    } else if (tag === 'select') {
      const selectEl = el as HTMLSelectElement;
      value = selectEl.options[selectEl.selectedIndex]?.text || null;
    } else if (el.getAttribute('aria-valuenow')) {
      value = el.getAttribute('aria-valuenow');
    }

    // Get level for headings
    let level: number | undefined;
    if (role === 'heading') {
      level = parseInt(el.getAttribute('aria-level') || tag.charAt(1), 10);
    }

    // Get href for links
    let href: string | undefined;
    if (tag === 'a' || role === 'link') {
      const rawHref = (el as HTMLAnchorElement).href || el.getAttribute('href');
      if (rawHref) {
        // Keep relative URLs as-is, truncate long absolute URLs
        href = rawHref.length > 200 ? rawHref.substring(0, 200) + '...' : rawHref;
      }
    }

    // Detect custom web components (tag name contains hyphen)
    const isCustomElement = tag.includes('-') ? true : undefined;

    return {
      role,
      name,
      description,
      state,
      value,
      level,
      href,
      isCustomElement,
    };
  });
}
