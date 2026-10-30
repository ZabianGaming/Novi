/** Focus a title's primary action once it is ready, without stealing later input. */
export function installTvTitleFocus(doc: Document, focus: (element: HTMLElement) => void) {
  const view = doc.defaultView!;
  let page: Element | null = null, key: string | null = null, handled = false;
  let frame = 0;
  const syncPage = () => {
    const next = doc.querySelector('[data-tv-title]');
    const nextKey = next?.getAttribute('data-tv-title') ?? null;
    if (next !== page || nextKey !== key) { page = next; key = nextKey; handled = false; }
  };
  const check = () => {
    frame = 0; syncPage();
    if (!page || handled) return;
    if (doc.querySelector('dialog[open],[aria-modal="true"]')) { handled = true; return; }
    const button = page.querySelector<HTMLButtonElement>('button[data-novi-action="play"][data-tv-primary-ready="true"]');
    if (!button || button.disabled || !button.getClientRects().length) return;
    handled = true; focus(button);
  };
  const schedule = () => { if (!frame) frame = view.requestAnimationFrame(check); };
  const interaction = () => { syncPage(); if (page) handled = true; };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-tv-title', 'data-tv-primary-ready', 'disabled'] });
  doc.addEventListener('keydown', interaction, true); doc.addEventListener('pointerdown', interaction, true); doc.addEventListener('wheel', interaction, true);
  schedule();
  return () => { observer.disconnect(); view.cancelAnimationFrame(frame); doc.removeEventListener('keydown', interaction, true); doc.removeEventListener('pointerdown', interaction, true); doc.removeEventListener('wheel', interaction, true); };
}
