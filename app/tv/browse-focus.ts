export interface BrowsePosition { route: string; group: string; key: string; index: number; y: number; rails: Array<{ id: string; left: number }> }
const groupSelector = '[data-tv-region],[data-tv-grid]';
const itemSelector = 'a[data-tv-key],button[data-tv-key]';
const groupId = (element: Element | null) => element?.getAttribute('data-tv-region') || element?.getAttribute('data-tv-grid') || '';
export function progressiveBrowseReady(root:HTMLElement,saved:BrowsePosition|null){
  if(root.getAttribute('data-tv-browse-complete')!=='false')return true;
  if(!saved)return root.getAttribute('data-tv-browse-ready')==='true';
  const group=Array.from(root.querySelectorAll<HTMLElement>(groupSelector)).find(item=>groupId(item)===saved.group);
  return Boolean(group&&Array.from(group.querySelectorAll<HTMLElement>(itemSelector)).some(item=>item.getAttribute('data-tv-key')===saved.key&&!item.matches(':disabled,[aria-disabled="true"]')));
}
export function readBrowsePosition(value: string | null, route: string): BrowsePosition | null {
  try {
    const entries: unknown = JSON.parse(value || '[]');
    if (!Array.isArray(entries)) return null;
    const saved = entries.find(entry => entry?.route === route);
    if (!saved || typeof saved.group !== 'string' || typeof saved.key !== 'string' || !Number.isInteger(saved.index) || saved.index < 0 || saved.index > 100 || !Number.isFinite(saved.y) || saved.y < 0 || saved.y > 100000 || !Array.isArray(saved.rails)) return null;
    return { route, group: saved.group.slice(0,160), key: saved.key.slice(0,160), index: saved.index, y: saved.y, rails: saved.rails.slice(0,12).filter((rail: {id?: unknown; left?: unknown}) => typeof rail?.id === 'string' && typeof rail.left === 'number' && Number.isFinite(rail.left) && rail.left >= 0 && rail.left < 100000) };
  } catch { return null; }
}
export function mergeBrowsePosition(value: string | null, position: BrowsePosition) {
  let entries: unknown;
  try { entries = JSON.parse(value || '[]'); } catch { entries = []; }
  return JSON.stringify([position, ...(Array.isArray(entries) ? entries.filter(entry => typeof entry?.route === 'string' && entry.route !== position.route).slice(0,7) : [])]);
}
/** Per-account, per-tab, bounded history. No polling or private metadata is stored. */
export function installBrowseFocus(root: HTMLElement, owner: string, view: Window = window, options: { entryFocus?: boolean; ready?: (saved:BrowsePosition|null) => boolean; onReady?: (restored: boolean) => void } = {}) {
  const doc = root.ownerDocument, storageKey = `novi:tv-browse:v1:${owner}`;
  const route = view.location.pathname + view.location.search;
  let last: HTMLElement | null = null, interacted = false;
  const elements = (group: Element) => Array.from(group.querySelectorAll<HTMLElement>(itemSelector)).filter(element => !element.matches(':disabled,[aria-disabled="true"]'));
  const save = () => {
    const active = doc.activeElement instanceof HTMLElement && root.contains(doc.activeElement) ? doc.activeElement : last;
    if (!active) return;
    const group = active.closest(groupSelector); if (!group) return;
    const position: BrowsePosition = { route, group: groupId(group), key: active.getAttribute('data-tv-key') || '', index: Math.max(0,elements(group).indexOf(active)), y: view.scrollY, rails: Array.from(root.querySelectorAll<HTMLElement>('[data-tv-region]')).map(rail => ({id:groupId(rail),left:rail.scrollLeft})) };
    try { view.sessionStorage.setItem(storageKey, mergeBrowsePosition(view.sessionStorage.getItem(storageKey),position)); } catch { /* Restricted storage must never prevent browsing. */ }
  };
  const track = (event: FocusEvent) => { if (event.target instanceof HTMLElement && root.contains(event.target)) last = event.target; };
  const interrupt = () => { interacted = true; };
  let frame = 0, observer: MutationObserver | null = null;
  function schedule() { if (!frame) frame = view.requestAnimationFrame(restore); }
  function restore() {
    frame = 0;
    if (interacted || doc.querySelector('dialog[open],[aria-modal="true"]')) { observer?.disconnect();options.onReady?.(false); return; }
    let position: BrowsePosition | null = null;
    const type = (view.performance?.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
    if (type === 'back_forward' || type === 'reload') {
      try { position = readBrowsePosition(view.sessionStorage.getItem(storageKey),route); } catch { /* Use entry focus. */ }
    }
    if (options.ready && !options.ready(position)) {
      if (!observer) { observer = new MutationObserver(schedule);observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-tv-history-ready','data-tv-browse-ready','data-tv-browse-complete','disabled']}); }
      return;
    }
    observer?.disconnect();
    const groups = Array.from(root.querySelectorAll<HTMLElement>(groupSelector));
    const group = position && groups.find(element => groupId(element) === position.group);
    const targets = group ? elements(group) : [];
    const target = position && (targets.find(element => element.getAttribute('data-tv-key') === position.key) || targets[Math.min(position.index,targets.length - 1)]);
    if (position) {
      for (const rail of position.rails) { const element = groups.find(element => groupId(element) === rail.id); if (element) element.scrollLeft = rail.left; }
      view.scrollTo(0,position.y);
    }
    const initial = target || (options.entryFocus === false ? null : root.querySelector<HTMLElement>('[data-tv-entry]') || root.querySelector<HTMLElement>(itemSelector));
    if (initial) {
      initial.focus({preventScroll:true}); last = initial;
      const header = doc.querySelector('header')?.getBoundingClientRect().bottom || 0;
      const hero = initial.closest('[data-tv-hero]');
      if (hero && initial.getBoundingClientRect().bottom - hero.getBoundingClientRect().top < view.innerHeight - header - 36) view.scrollBy(0,hero.getBoundingClientRect().top - header - 20);
      else {
        const box = initial.getBoundingClientRect();
        if (box.top < header + 16 || box.bottom > view.innerHeight - 16) {
          initial.scrollIntoView({block:'nearest',inline:'nearest'});
          if (initial.getBoundingClientRect().top < header + 16) view.scrollBy(0,initial.getBoundingClientRect().top - header - 16);
        }
      }
    }
    options.onReady?.(Boolean(target));
  }
  schedule();
  doc.addEventListener('focusin',track);
  doc.addEventListener('keydown',interrupt,true); doc.addEventListener('pointerdown',interrupt,true);
  view.addEventListener('pagehide',save); root.addEventListener('click',save,true);
  return { save, dispose() { view.cancelAnimationFrame(frame);observer?.disconnect(); doc.removeEventListener('focusin',track); doc.removeEventListener('keydown',interrupt,true); doc.removeEventListener('pointerdown',interrupt,true); view.removeEventListener('pagehide',save); root.removeEventListener('click',save,true); } };
}
