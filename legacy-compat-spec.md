# Legacy Client Compatibility Specification

## Context

Three client sites were audited to understand how they integrate the Invintus player and what custom CSS/JS they use to target, style, or control it. This spec defines what the new player (refactor branch) must support to avoid breaking these clients during migration.

**Sites audited:**
- Pierce County, WA (iframe embed)
- Leon County, FL (SDK embed with custom JS)
- TVW.org (WordPress plugin + SDK embed with deep CSS)

---

## 1. Compatibility Matrix

| Concern | Pierce County | Leon County | TVW.org | New Player Status |
|---------|--------------|-------------|---------|-------------------|
| `Invintus.launch()` | N/A (iframe) | Yes | Yes (via WP plugin) | Supported |
| `Invintus.seek()` | N/A | Yes (agenda nav) | Managed by plugin | Supported |
| `Invintus.play/pause/stop` | N/A | Not used | Managed by plugin | Supported |
| `Invintus.getCurrentTime` | N/A | Not used | Managed by plugin | Supported |
| `Invintus.getPlayer` | N/A | Not used | Unknown | Supported |
| `window.InvintusJwplayer` alias | N/A | Commented-out JWPlayer code | N/A | Supported (index.tsx) |
| `.invintus-player` wrapper class | N/A | Yes | Yes | Supported |
| `data-eventid` attribute | N/A | Yes | Yes | Supported (loader.js) |
| `data-uid` attribute | N/A | Yes | Yes | Supported |
| `data-simple` attribute | N/A | No | Yes | **Needs verification** |
| `data-clientid` attribute | N/A | No (passed via JS) | No (passed via plugin) | Supported (loader.js) |
| `#myElement` container ID | N/A | Yes | No | **See Section 3** |
| Video.js classes (`vjs-*`) | N/A | Yes (SDK-rendered) | Yes (SDK-rendered) | **REMOVED — See Section 2** |
| iframe embed | Yes | No | No | Needs separate path |

---

## 2. Critical: Video.js Class Removal

### Problem

The old player was built on **Video.js**, which rendered a DOM tree with `vjs-*` prefixed classes. The refactor branch **completely removed Video.js** in favor of native `<video>` + HLS.js + custom React components.

Two clients have **theme CSS rules targeting these classes**:

**TVW.org** (`tvw/style.css`) — 50+ rules including:
```css
.invintus-player[data-simple]:not([data-simple="1"]) .inv-underlay .inv-underlay--title h3 { ... }
.invintus-player[data-simple]:not([data-simple="1"]) .inv-tab--content.transcript .inv-transcript--actions .transcript--keyword__search input[type="text"] { ... }
```

These target **Invintus-namespaced classes** (`inv-underlay`, `inv-tab--content`, `inv-transcript--actions`), NOT Video.js classes. These classes appear to come from `app.css` (the Invintus SDK CSS), so they should still work as long as the new player preserves these class names.

**Leon County** loads `//player.invintus.com/app.css` which renders the Video.js player. Their custom CSS is limited to inline `box-shadow` on containers — no `vjs-*` targeting.

### What the old SDK rendered (Video.js DOM)
```
.invintus-player
  #inv-player .inv-published-event
    #invintus__player-wrapper .inv-player--wrapper
      .vjs-invintus .vjs-big-play-centered .vjs-fill .player-{id}-dimensions
        video.vjs-tech
        .vjs-poster
        .vjs-loading-spinner
        .vjs-control-bar
          .vjs-play-control
          .vjs-volume-panel
          .vjs-current-time
          .vjs-progress-control
          .vjs-fullscreen-control
          .vjs-invintus-settings
          .vjs-invintus-captions-button
          .vjs-invintus-spacer
```

### What the new player renders
```
.invintus-player
  .invintus-player-root
    #invintus-player-main .invintus--stack
      [data-player-container]
        video
        CenterOverlay
        CaptionDisplay
        ControlBar (data attributes)
      Underlay, Tabs, etc.
```

### Action Required

**No `vjs-*` compatibility shim is needed.** Neither Leon County nor TVW target `vjs-*` classes in their custom CSS. The `vjs-*` classes were only present inside the SDK-rendered DOM, and clients styled around them using the `inv-*` / `invintus-*` namespace instead. The new player already preserves these.

However, verify these internal class names are still emitted by the new player:
- `inv-player` (id)
- `invintus__player-wrapper` (id)
- `inv-published-event`
- `inv-player--wrapper`
- `inv-underlay`, `inv-underlay--title`, `inv-underlay--categories`
- `inv-tab--content`, `inv-transcript--actions`
- `invintus--stack`
- `invintus--tab`

**Current status in refactor branch** (`legacy-classnames.ts`):
```ts
export default {
    wrapper: 'invintus-player',
    tab: 'invintus--tab',
    agenda: { item: 'agenda-item' },
    player: 'invintus__player-wrapper',
    stack: { wrapper: 'invintus--stack' }
}
```

This only covers 5 classes. **The following are missing and must be added or verified:**
- `inv-player` (element ID)
- `inv-published-event`
- `inv-player--wrapper`
- `inv-underlay` / `inv-underlay--title` / `inv-underlay--categories`
- `inv-tab--content.transcript`
- `inv-transcript--actions`
- `transcript--keyword__search`

---

## 3. SDK API Compatibility

### `Invintus.seek(seconds)` — CRITICAL for Leon County

Leon County calls `Invintus.seek(seek_time)` directly from their `goto_item()` function when users click agenda items in their sidebar. This is their primary video-agenda linking mechanism.

```js
// Leon County's custom code
function goto_item(item_id, item_no, seek_time) {
    Invintus.seek(seek_time);
    load_item('../new_view.asp?item_no=' + item_no + '&meeting_date=...');
}
```

**Current new player API (index.tsx):**
```ts
seek(pos, uid?) {
    getInstance(uid).actor.send({ type: PlayerEvents.SEEK, position: pos });
}
```

**Status:** Supported. The function signature is compatible. Verify `pos` accepts the same format (seconds as number).

### `Invintus.launch(options)` — CRITICAL for both Leon County and TVW

**Leon County calls directly:**
```js
Invintus.launch({
    "clientID": 4853176732,
    "eventID": 2026021001,
    "autoStartStream": true
});
```

**TVW calls via WordPress plugin** (`frontend.js`) which reads data attributes and calls launch.

**Current new player (index.tsx):** Supported. The `launch()` function accepts these exact parameters.

### `#myElement` container ID — Leon County

Leon County uses `id="myElement"` on their player div:
```html
<div id="myElement" class="invintus-player" data-uid="das5swQs" data-eventid="...">
```

The new player finds mount nodes via `.invintus-player` class selector, not ID. This should work fine since the div has both.

### Global aliases — Backward compat

The new player already exposes these aliases (index.tsx line 177):
```ts
["Invintus", "InvintusJwplayer", "InvintusPersistentPlayer", "InvintusPersistentStreamPlayer"]
```

Leon County has commented-out JWPlayer code referencing `jwplayer("myElement")` — this is dead code and doesn't need support.

---

## 4. CSS Custom Property Passthrough

The new player's theming system uses `--player-*` CSS custom properties on `.invintus-player`. This is the correct approach for client customization going forward.

**No audited client currently uses CSS custom properties.** They all predate this system. However, TVW's WordPress theme could adopt them to replace their 50+ rules targeting internal classes.

### Recommendation

Document these as the **official** client styling API:
```css
.invintus-player {
  --player-accent: #e11d48;
  --player-text: #333;
  --player-modal: #fff;
  --player-tint: #000;
  --player-border: #ccc;
  --player-radius: 0.375rem;
  --player-font-family: "Custom Font", sans-serif;
}
```

---

## 5. Iframe Embed Path — Pierce County

Pierce County uses a bare iframe embed:
```html
<iframe src="https://player.invintus.com/?clientID=1872740071&eventID=2026031012"
        width="494" height="286" allowfullscreen
        title="council meeting video"></iframe>
```

The player's `index.html` already supports this — it reads `clientID` and `eventID` from query string parameters and auto-launches. **No changes needed.**

Verify that `player.invintus.com/index.html` (or the equivalent route) still renders the player from query params when loaded directly in an iframe.

---

## 6. Legacy Class Preservation Module

### Proposal

Expand `legacy-classnames.ts` into a proper compatibility module that:
1. Maps all legacy class names that clients target
2. Is imported by components that render these classes
3. Can be feature-flagged or removed in a future major version

```ts
// src/app/lib/legacy-classnames.ts

/**
 * Legacy CSS class names preserved for backward compatibility with
 * client sites that target internal player DOM structure.
 *
 * Clients known to depend on these:
 * - TVW.org (WordPress theme CSS)
 * - Leon County, FL (container styling)
 *
 * These can be removed once all clients have migrated to the
 * CSS custom property theming API (--player-* tokens).
 *
 * @deprecated Target removal: next major version after full client migration
 */
export const LEGACY_CLASSES = {
  // Container structure
  wrapper: 'invintus-player',
  playerWrapper: 'invintus__player-wrapper',
  playerRoot: 'inv-player',               // also used as element ID
  publishedEvent: 'inv-published-event',
  playerWrapperInner: 'inv-player--wrapper',
  stack: 'invintus--stack',

  // Tabs & content
  tab: 'invintus--tab',
  tabContent: 'inv-tab--content',

  // Underlay (event info overlay)
  underlay: 'inv-underlay',
  underlayTitle: 'inv-underlay--title',
  underlayCategories: 'inv-underlay--categories',

  // Transcript
  transcriptActions: 'inv-transcript--actions',
  transcriptSearch: 'transcript--keyword__search',

  // Agenda
  agendaItem: 'agenda-item',

  // Block wrapper (WP plugin)
  block: 'invintus-block',
  playerWrapperOuter: 'invintus-player-wrapper',

  // Modal
  modal: 'invintus-modal',
  modalContent: 'invintus-modal-content',
  modalTitle: 'invintus-modal-title',
  modalBody: 'invintus-modal-body',
  modalFooter: 'invintus-modal-footer',
  modalClose: 'invintus-modal__close-modal',
} as const;

export type LegacyClassName = typeof LEGACY_CLASSES[keyof typeof LEGACY_CLASSES];
```

### Usage in components

```tsx
import { LEGACY_CLASSES } from '@app/lib/legacy-classnames';

// In Layout.tsx
<main id="invintus-player-main" className={cn('...tailwind-classes', LEGACY_CLASSES.stack)}>

// In player wrapper
<div id={LEGACY_CLASSES.playerRoot} className={cn('...', LEGACY_CLASSES.publishedEvent)}>
  <div id="invintus__player-wrapper" className={cn('...', LEGACY_CLASSES.playerWrapperInner)}>
```

This makes legacy class usage **explicit, searchable, and removable**.

---

## 7. Implementation Checklist

### Must Do (blocks client migration)

- [ ] Verify `Invintus.seek(seconds)` accepts numeric seconds (Leon County depends on this)
- [ ] Verify iframe embed path still works with `?clientID=X&eventID=Y` query params (Pierce County)
- [ ] Verify `Invintus.launch({ clientID, eventID, autoStartStream })` works when called after `app.js` loads (Leon County calls this explicitly)
- [ ] Expand `legacy-classnames.ts` to include all classes from Section 6
- [ ] Apply legacy classes to corresponding components (Layout, player wrapper, underlay, tabs, transcript, modal)
- [ ] Verify `#inv-player` element ID is still rendered (TVW CSS targets this)
- [ ] Verify `#invintus__player-wrapper` element ID is still rendered
- [ ] Verify `data-simple` attribute on `.invintus-player` is read and handled (TVW uses this)

### Should Do (improves migration experience)

- [ ] Add `@deprecated` JSDoc to all legacy class references
- [ ] Add build-time report listing all components using legacy classes
- [ ] Document CSS custom property theming API for client migration guides
- [ ] Test with Leon County's `goto_item()` pattern (seek + external content load)
- [ ] Test with TVW's WordPress plugin initialization flow

### Nice to Have (post-migration cleanup)

- [ ] Feature flag to disable legacy class emission
- [ ] Migration guide for clients: "Replace X CSS selector with --player-Y custom property"
- [ ] Automated test that loads each client page and verifies player renders

---

## 8. Client-Specific Migration Notes

### Pierce County (LOW risk)
- Bare iframe embed, no custom CSS/JS
- Will work as-is if iframe URL path is preserved
- Dead `createPlayer` JS function can be ignored

### Leon County (MEDIUM risk)
- Calls `Invintus.seek()` from custom `goto_item()` function
- Calls `Invintus.launch()` explicitly after loading `app.js`
- Has inline `box-shadow` CSS on container divs (not affected by player internals)
- Uses `#myElement` as container ID (player finds by `.invintus-player` class, so fine)
- Uses Bootstrap 4 grid around player (no conflict)
- **Test:** Click agenda item → verify video seeks to correct timestamp

### TVW.org (HIGH risk)
- WordPress plugin manages player lifecycle
- 50+ CSS rules in theme target `inv-*` / `invintus-*` internal classes
- Deeply styles transcript search input, underlay titles, event listings
- Uses `data-simple` attribute for layout variants
- WP REST API custom post type `invintus_video`
- **Test:** Verify all legacy classes render → theme CSS applies correctly
- **Long-term:** Help TVW migrate to `--player-*` custom properties
