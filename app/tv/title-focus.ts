/** Focus a title's primary action once it is ready, without stealing later input. */
export function installTvTitleFocus(doc: Document, focus: (element: HTMLElement) => void) {
  const view = doc.defaultView!;
  let page: Element | null = null, key: string | null = null, handled = false;
  let frame = 0;
  const syncPage = () => {
    const next = doc.querySelector('[data-tv-title-screen]') || doc.querySelector('[data-tv-title]');
    const nextKey = next?.getAttribute('data-tv-title-screen') || next?.getAttribute('data-tv-title') || null;
    if (next !== page || nextKey !== key) { page = next; key = nextKey; handled = false; }
  };
  const check = () => {
    frame = 0; syncPage();
    if (!page || handled) return;
    if (page.hasAttribute('data-tv-focus-pending')) return;
    if (page.hasAttribute('data-tv-focus-restored')) {handled = true;return;}
    if (doc.querySelector('dialog[open],[aria-modal="true"]')) { handled = true; return; }
    const episodeEntry = view.location?.hash === '#episodes';
    const episode = episodeEntry ? page.querySelector('[data-tv-episode-selected]') || page.querySelector('[data-tv-episode-row]') : null;
    const button = episodeEntry ? episode?.querySelector<HTMLButtonElement>('button[data-episode-play][data-tv-primary-ready="true"]') : page.querySelector<HTMLButtonElement>('button[data-novi-action="play"][data-tv-primary-ready="true"]');
    if (!button && episodeEntry && (!episode || !episode.querySelector('button[data-episode-play]'))) {
      const season = page.querySelector<HTMLElement>('[data-tv-region="seasons"] a[aria-current="page"]');
      if (season) {handled = true;focus(season);} return;
    }
    if (!button && !episodeEntry && page.querySelector('[data-tv-title][data-tv-history-ready="true"]')) {
      const library = page.querySelector<HTMLButtonElement>('[data-tv-region="title-playback"] button[data-tv-key="watchlist"]:not(:disabled)');
      if (library?.getClientRects().length) {handled = true;focus(library);} return;
    }
    if (!button || button.disabled || !button.getClientRects().length) return;
    handled = true; focus(button);
  };
  const schedule = () => { if (!frame) frame = view.requestAnimationFrame(check); };
  const interaction = () => { syncPage(); if (page) handled = true; };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-tv-title', 'data-tv-title-screen', 'data-tv-focus-pending', 'data-tv-focus-restored', 'data-tv-primary-ready', 'disabled'] });
  doc.addEventListener('keydown', interaction, true); doc.addEventListener('pointerdown', interaction, true); doc.addEventListener('wheel', interaction, true);
  schedule();
  return () => { observer.disconnect(); view.cancelAnimationFrame(frame); doc.removeEventListener('keydown', interaction, true); doc.removeEventListener('pointerdown', interaction, true); doc.removeEventListener('wheel', interaction, true); };
}
