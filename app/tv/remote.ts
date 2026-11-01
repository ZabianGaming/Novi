import { installTvTitleFocus } from "./title-focus.ts";
import { belowHeader, nextSpatialTarget, remoteKey, type Direction } from "./navigation.ts";
import { nextRegionTarget, type RegionMemory } from "./region-navigation.ts";
import { nextGridTarget } from "./grid-navigation.ts";

const focusable = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[tabindex]';
const clickable = 'a[href],button,summary,[role="button"]';
function available(element: HTMLElement) {
  if (element.matches(':disabled,[aria-disabled="true"],[tabindex="-1"]') || element.closest('[data-tv-arrow-skip],[hidden],[inert],[aria-hidden="true"],dialog:not([open])')) return false;
  const style = getComputedStyle(element), bounds = element.getBoundingClientRect();
  return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0 && bounds.width > 0 && bounds.height > 0;
}
function textEditing(element: Element) { return element.matches('textarea,select,[contenteditable]:not([contenteditable="false"]),input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"])'); }

/** Only installed in TV mode. Existing component keyboard handlers take priority. */
export function installTvRemote(doc: Document = document, onBack?: () => void) {
  const view = doc.defaultView!;
  const regionMemory: RegionMemory = new Map();
  const focus = (element: HTMLElement) => {
    doc.querySelectorAll('[data-tv-focused]').forEach(node => node.removeAttribute('data-tv-focused'));
    element.setAttribute('data-tv-focused', 'true');
    try { element.focus({ preventScroll: true }); } catch { element.focus(); }
    try { element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" }); }
    catch { element.scrollIntoView(false); }
    if (!element.closest('dialog[open],[aria-modal="true"],header')) {
      const header = doc.querySelector('header');
      const top = element.getBoundingClientRect().top, bottom = header?.getBoundingClientRect().bottom ?? 0;
      if (top < bottom + 16) view.scrollBy(0, top - bottom - 16);
      const hero = element.closest('[data-tv-hero]');
      if (hero && element.getBoundingClientRect().bottom - hero.getBoundingClientRect().top < view.innerHeight - bottom - 36) view.scrollBy(0,hero.getBoundingClientRect().top - bottom - 20);
    }
  };
  const disposeTitleFocus = installTvTitleFocus(doc, focus);
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const key = remoteKey(event.key, event.keyCode || event.which);
    if (key === "TVBack" || event.keyCode === 461) {
      event.preventDefault();
      // Let existing Escape handlers close popups/search/player and restore focus.
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const target = doc.activeElement || doc.body;
      const overlay = doc.querySelector('dialog[open],[aria-modal="true"],[role="menu"],[aria-expanded="true"][aria-controls]');
      target.dispatchEvent(escape);
      if (!escape.defaultPrevented) {
        const dialogs = Array.from(doc.querySelectorAll<HTMLDialogElement>('dialog[open]'));
        const dialog = dialogs[dialogs.length - 1];
        if (dialog) { const cancel = new Event('cancel', { cancelable: true }); if (dialog.dispatchEvent(cancel)) dialog.close(); }
      }
      if (!overlay && !escape.defaultPrevented) {
        if (onBack) onBack();
        else if (view.history.length > 1) view.history.back();
      }
      return;
    }
    const active = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    if (key === "Enter") {
      if (!active || textEditing(active)) return;
      // Native Enter activates links/buttons once; normalize legacy keyCode-only OK.
      if (event.key !== "Enter" && active.matches(clickable)) { event.preventDefault(); active.click(); }
      if (active.getAttribute('aria-controls')) view.requestAnimationFrame(() => {
        if (active.getAttribute('aria-expanded') !== 'true') return;
        const region = doc.getElementById(active.getAttribute('aria-controls')!);
        const first = region && Array.from(region.querySelectorAll<HTMLElement>(focusable)).find(available);
        if (first) focus(first);
      });
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
    if (active && textEditing(active) && !(active.hasAttribute("data-tv-arrow-exit") && (key === "ArrowDown" || key === "ArrowUp"))) return;
    if (active?.closest('[role="menu"]')) return;
    const modals = Array.from(doc.querySelectorAll<HTMLElement>('dialog[open],[aria-modal="true"]')).filter(available);
    const modal = modals[modals.length - 1];
    const controlled = active?.getAttribute('aria-expanded') === 'true' ? doc.getElementById(active.getAttribute('aria-controls') || '') : null;
    const popup = active?.closest<HTMLElement>('[data-tv-focus-scope]') || controlled;
    const scope = popup && (!modal || modal.contains(popup)) ? popup : modal || doc.body;
    const targets = Array.from(scope.querySelectorAll<HTMLElement>(focusable)).filter(available);
    // The full-video click surface overlaps every control; do not navigate into it.
    const headerBottom = !modal && !popup ? doc.querySelector('header')?.getBoundingClientRect().bottom ?? 0 : 0;
    const boxFor = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      return belowHeader({ left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height }, element.closest('header') ? box.top : headerBottom);
    };
    const candidates = targets.filter(element => !element.hasAttribute('data-tv-surface') && boxFor(element).height > 0);
    const origin = active && candidates.includes(active) ? active : null;
    // Include offscreen rows so Up can restore a preceding rail after scrolling.
    const regionItems = !modal && !popup ? targets.filter(element => !element.hasAttribute('data-tv-surface')).map(element => {
      const region = element.closest('[data-tv-region]')?.getAttribute('data-tv-region');
      return { target: element, region: region || null, key: element.getAttribute('data-tv-key') || element.id || element.getAttribute('href') || String(targets.indexOf(element)) };
    }) : [];
    const grid = !modal && !popup && origin?.closest('[data-tv-grid]');
    const gridMembers = grid ? targets.filter(element => element.closest('[data-tv-grid]') === grid) : [];
    let gridTarget = grid && origin ? nextGridTarget(origin, gridMembers.map(element => ({ target:element, box:element.getBoundingClientRect() })),key as Direction) : undefined;
    if (grid && gridTarget === undefined && (key === 'ArrowUp' || key === 'ArrowDown')) {
      const down = key === 'ArrowDown', boundary = targets.indexOf(down ? gridMembers[gridMembers.length - 1] : gridMembers[0]);
      const neighbor = targets[boundary + (down ? 1 : -1)], region = neighbor?.closest('[data-tv-region]')?.getAttribute('data-tv-region');
      if (region) {
        const members = regionItems.filter(item => item.region === region), saved = regionMemory.get(region);
        gridTarget = (members.find(item => item.key === saved?.key) || members[0])?.target;
      }
    }
    const regionTarget = gridTarget !== undefined ? gridTarget : origin ? nextRegionTarget(origin, regionItems, regionMemory, key as Direction) : undefined;
    const target = regionTarget !== undefined ? regionTarget : origin ? nextSpatialTarget(boxFor(origin), candidates.filter(element => element !== origin).map(element => ({ target: element, box: boxFor(element) })), key as Direction)
      : candidates.find(element => element.getAttribute('aria-current') === 'page') || candidates[0];
    event.preventDefault();
    if (target) focus(target);
  };
  // Bubble after React's handlers, including TV keys targeted at window itself.
  view.addEventListener('keydown', onKey);
  const onFocus = (event: FocusEvent) => {
    doc.querySelectorAll('[data-tv-focused]').forEach(node => { if (node !== event.target) node.removeAttribute('data-tv-focused'); });
  };
  doc.addEventListener('focusin', onFocus);

  type Press = { target: HTMLElement; x: number; y: number; time: number; travel: number; scroll: [Element, number, number][]; id: number };
  let press: Press | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let recovered: HTMLElement | null = null;
  let recoveredUntil = 0;
  const clear = () => { press = null; if (timer) clearTimeout(timer); timer = undefined; };
  const down = (event: PointerEvent) => {
    clear(); recovered = null;
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.metaKey || event.altKey || !(event.target instanceof Element)) return;
    const target = event.target.closest<HTMLElement>(clickable);
    if (!target || !available(target) || textEditing(event.target)) return;
    const scroll: Press['scroll'] = [];
    for (let node: Element | null = target; node; node = node.parentElement) scroll.push([node, node.scrollLeft, node.scrollTop]);
    press = { target, x: event.clientX, y: event.clientY, time: Date.now(), travel: 0, scroll, id: event.pointerId };
  };
  const move = (event: PointerEvent) => { if (press && press.id === event.pointerId) press.travel = Math.max(press.travel, Math.hypot(event.clientX - press.x, event.clientY - press.y)); };
  const up = (event: PointerEvent) => {
    if (!press || press.id !== event.pointerId) return;
    move(event);
    const pending = press;
    const released = event.target instanceof Element ? event.target.closest(clickable) : null;
    const bounds = pending.target.getBoundingClientRect();
    const near = event.clientX >= bounds.left - 18 && event.clientX <= bounds.right + 18 && event.clientY >= bounds.top - 18 && event.clientY <= bounds.bottom + 18;
    if (pending.travel > 18 || !near || released && released !== pending.target || Date.now() - pending.time > 800 || pending.scroll.some(([node,x,y]) => node.scrollLeft !== x || node.scrollTop !== y)) { clear(); return; }
    // A normal click follows pointerup. Recover only if the browser drops it.
    timer = setTimeout(() => {
      clear();
      if (!pending.target.isConnected || !available(pending.target)) return;
      recovered = pending.target; recoveredUntil = Date.now() + 500; focus(pending.target); pending.target.click();
    }, 80);
  };
  const click = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(clickable);
    if (press?.target === target) clear();
    // Suppress a delayed native click after our recovery, never a new press.
    if (event.isTrusted && recovered === target && Date.now() <= recoveredUntil) { event.preventDefault(); event.stopImmediatePropagation(); recovered = null; }
  };
  const drag = (event: DragEvent) => { if (press && event.target instanceof Element && press.target.contains(event.target)) event.preventDefault(); };
  doc.addEventListener('pointerdown', down, true); doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerup', up, true); doc.addEventListener('pointercancel', clear, true);
  doc.addEventListener('click', click, true); doc.addEventListener('dragstart', drag, true);
  return () => {
    disposeTitleFocus(); clear(); view.removeEventListener('keydown', onKey); doc.removeEventListener('focusin', onFocus);
    doc.removeEventListener('pointerdown', down, true); doc.removeEventListener('pointermove', move, true); doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('pointercancel', clear, true); doc.removeEventListener('click', click, true); doc.removeEventListener('dragstart', drag, true);
    doc.querySelectorAll('[data-tv-focused]').forEach(node => node.removeAttribute('data-tv-focused'));
  };
}
