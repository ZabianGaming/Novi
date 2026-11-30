# UI cleanup branch (`ui-cleanup`)

A UI overhaul across desktop, mobile and TV: fixing odd behavior and tidying
layouts. Started 2026-11-30 from `main` at `41980d5`. Move this to
`docs/archive/` once the branch merges.

## Delivered

| Issue | Change | Where |
|---|---|---|
| #35 | H:MM:SS playback time on the standalone TV player and offline Files player. The web player, React TV controls and audiobook player already used it. | `installer/webos/standalone/player.js`, `public/offline-player.js` |
| #29 | Play/Resume matches the other title actions until focused, then takes the light fill. | `installer/webos/standalone/launcher.css` |
| #29 | Pointer hover focuses TV controls (see notes below). | `installer/webos/standalone/launcher.js` |
| #36 | Remove from Continue Watching on title pages: More options menu on web (desktop and mobile share it), an icon action on TV. | `app/title-actions.tsx`, `app/title/continue-removal.ts`, `section=continue-dismiss` in the TV handler |
| — | Start over beside Resume on mobile title pages (mobile CSS had hidden it); full-size outlined button with icon on web. Desktop and TV already offered it. | `app/title/mobile-details.module.css`, `app/title-actions.tsx` |

## Issue #29 research notes

- Every TV surface (hosted `/tv`, LG webOS, Samsung Tizen) runs the standalone
  ES5 client in `installer/webos/standalone/`; the React `app/tv/*` controls
  are not what TVs show, so TV fixes belong in the standalone client.
- The client navigates by `document.activeElement` and per-element `onfocus`
  handlers that record the row and column. Focusing the hovered control
  therefore keeps arrow navigation consistent with no separate hover state.
- The LG Magic Remote sends ordinary mouse events and hides its cursor when
  arrow keys are pressed. Hover focus reacts only to `mousemove` with changed
  coordinates, so content scrolling under a still cursor (including Chromium's
  synthetic post-scroll events) does not move focus.
- Hover focus uses `preventScroll` and skips the episode rail's auto-align, so
  the hovered item stays under the pointer. It never takes focus away from a
  text field (on-screen keyboard), and modal dialogs keep focus inside.
- Needs a hands-on check on an LG TV with the Magic Remote before release
  (add to the [TV manual checklist](../tv/tv-manual-test-checklist.md) when verified).

## Continue Watching removal semantics

Removal writes the existing account dismissal (`novi_continue_dismissals`), as
the card menu does. Progress, completion and history are kept; Resume still
resumes on the title page, and any newer playback returns the title to the row.

## Web playback overlay redesign

Built from the owner's mockups (2026-11-30). Markup lives in `app/watch/player.tsx`
(kept inline so the player fixture tests can walk it); styles are in
`app/watch/overlay.module.css` with `watch.module.css` still owning fade and
pointer-events. TV (`TvPlayerControls`) and native-controls mode are unchanged.

- Cast appears only when the browser reports a device (Remote Playback API or
  AirPlay, preferred on Safari); MSE/HLS.js streams usually cannot cast. Picture in
  picture was removed at the owner's request.
- Try New Version sits in the toolbar and keeps today's behavior (reject this copy, resume another).
  A list of saved versions inside the player, as in the mockup, is a follow-up.
- Deliberately left out: the thumbnail scrub preview (owner deferred it), the
  top-right "more" menu (Settings covers it), and the centered "Novi" wordmark.

## Next on this branch

- TV player overlay refresh, if wanted.
- Further cross-platform cleanup as issues are found.
