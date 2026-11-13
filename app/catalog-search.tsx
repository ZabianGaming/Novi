"use client";

import { useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { MobileSearch } from "./mobile-search";
import ui from "./catalog-search.module.css";
import type { SearchSort } from "@/modules/discovery/search-page";
import { CatalogSearchClient, emptySearch, searchKey } from "./catalog-search-client";
import { CardGrid } from "./catalog-card";
import styles from "./content-browser.module.css";
import mobile from "./mobile.module.css";
import { MobileIcon } from "./mobile-icon";
import { SearchHistoryClient, type SearchHistoryState } from "./search-history-client";
import { MobileBottomNav } from "./catalog-header";
import type { PlaylistSummary } from "@/modules/playlists/store";
import { matchingPlaylists } from "./catalog-search-view";
import { PlaylistSearchResults } from "./playlist-search-results";
import { playlistRequest } from "./playlists/dialog";

const MIN_QUERY = 2;
const MAX_QUERY = 120;

export type SearchScope = "all" | "series" | "movie";
const SCOPES: Array<{ value: SearchScope; label: string }> = [{ value: "all", label: "All" }, { value: "movie", label: "Movies" }, { value: "series", label: "TV Shows" }];

/** The catalog search overlay: types are answered as you type, and the provider does the fuzzy work. */
export function CatalogSearch({ scope: initialScope, onClose, suggestions = [], popularTitles = [] }: { scope: SearchScope; onClose: () => void; suggestions?: string[]; popularTitles?: CatalogItem[] }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [fullResults, setFullResults] = useState(false);
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [outcome, setOutcome] = useState(emptySearch);
  const [publicPlaylists, setPublicPlaylists] = useState<PlaylistSummary[]>([]);
  const searchClient = useRef<CatalogSearchClient | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState<SearchHistoryState>({ queries: [], loading: true, pending: 0, message: null });
  const historyClient = useRef<SearchHistoryClient | null>(null);
  const recent = history.queries;
  function remember(value: string) { void historyClient.current?.remember(value); }
  function removeRecent(value: string) { void historyClient.current?.forget(value); }
  const wanted = query.trim().slice(0, MAX_QUERY);
  const requestKey = searchKey(wanted, scope, sort);
  const answered = outcome.request === requestKey;
  const searching = wanted.length >= MIN_QUERY && (!answered || outcome.loading);
  const playlists = matchingPlaylists(wanted, publicPlaylists);

  useEffect(() => {
    const controller = new AbortController();
    // Public summaries use the signed-in user's existing permissions. This
    // supplemental result must not delay or fail the media provider's search.
    void playlistRequest<{ playlists: PlaylistSummary[] }>("/api/v1/playlists/public", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setPublicPlaylists(value.playlists); })
      .catch(() => { /* Media search remains available if public playlists are unavailable. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    input.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    const client = new CatalogSearchClient(setOutcome);
    searchClient.current = client;
    return () => { client.dispose(); searchClient.current = null; };
  }, []);
  useEffect(() => {
    const client = new SearchHistoryClient(setHistory); historyClient.current = client;
    const reload = () => { void client.load(); };
    const visibility = () => { if (document.visibilityState === "hidden") client.clear(); else reload(); };
    const frame = requestAnimationFrame(reload);
    window.addEventListener("focus", reload); document.addEventListener("visibilitychange", visibility);
    return () => { cancelAnimationFrame(frame); client.dispose(); historyClient.current = null; window.removeEventListener("focus", reload); document.removeEventListener("visibilitychange", visibility); };
  }, []);

  useEffect(() => {
    const popup = (target: Element) => {
      const container = target.closest('[role="menu"], dialog, [role="dialog"]');
      return container && container !== layer.current;
    };
    const close = (event: KeyboardEvent) => {
      if (window.matchMedia("(max-width:720px)").matches) return;
      if (event.key === "Escape" && !event.defaultPrevented && !(event.target instanceof Element && popup(event.target))) onClose();
    };
    const outside = (event: MouseEvent) => {
      if (window.matchMedia("(max-width:720px)").matches) return;
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest("[data-search-content]") || popup(event.target)) return;
      const element = layer.current;
      // Dragging or clicking the results scrollbar must keep search open.
      if (element && event.clientX >= element.getBoundingClientRect().left + element.clientWidth) return;
      onClose();
    };
    window.addEventListener("keydown", close);
    // Capture runs before the Search button opens this overlay, so that opening
    // click cannot also dismiss it when React flushes effects synchronously.
    window.addEventListener("click", outside, true);
    return () => { window.removeEventListener("keydown", close); window.removeEventListener("click", outside, true); };
  }, [onClose]);

  useEffect(() => {
    searchClient.current?.search(wanted, scope, sort);
    layer.current?.scrollTo({ top: 0 });
  }, [scope, sort, wanted]);

  useEffect(() => {
    if (!answered || outcome.loading || outcome.message || outcome.nextOffset === null || !sentinel.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) searchClient.current?.loadMore();
    }, { root: layer.current, rootMargin: "300px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [answered, fullResults, outcome.loading, outcome.message, outcome.nextOffset]);

  const message = answered ? outcome.message : null;
  const visible = answered ? outcome.items : [];
  const ready = wanted.length >= MIN_QUERY && !searching;
  function submit(value: string) {
    setQuery(value); setFullResults(true); remember(value);
    layer.current?.scrollTo({ top: 0 });
    if (window.matchMedia("(max-width:720px)").matches) input.current?.blur();
  }
  function showAll() {
    setFullResults(true); remember(wanted); input.current?.blur();
    layer.current?.scrollTo({ top: 0 });
  }

  return <div ref={layer} className={`${styles.searchLayer} ${mobile.searchScreen} ${ui.root}`} role="dialog" aria-modal="true" aria-label="Search catalog">
    <div className={`${styles.searchTop} ${ui.searchTop}`} data-search-content>
      <div className={styles.searchForm}>
        <MobileIcon name="search" />
        <label className={styles.srOnly} htmlFor="catalog-search">Search catalog</label>
        <input id="catalog-search" data-tv-arrow-exit ref={input} name="query" type="search" autoComplete="off" maxLength={MAX_QUERY} placeholder="Search for a title…" value={query} enterKeyHint="search" onChange={(event) => { setQuery(event.target.value); setFullResults(false); }} onKeyDown={(event) => { if (event.key === "Enter" && wanted.length >= MIN_QUERY) { event.preventDefault(); submit(wanted); } }} />
        {searching ? <em className={`${styles.searchBusy} ${ui.desktopOnly}`}>Searching…</em> : null}
      </div>
      <button className={styles.closeSearch} type="button" onClick={onClose} aria-label="Close search"><MobileIcon name="close" /></button>
    </div>
    <div className={`${styles.searchChips} ${mobile.searchFilters} ${ui.filters}`} data-search-content role="group" aria-label="Search filters">
      {SCOPES.map((option) => <button key={option.value} type="button" className={scope === option.value ? styles.chipActive : styles.chip} aria-pressed={scope === option.value} onClick={() => setScope(option.value)}>{option.label}</button>)}
      <label className={`${styles.searchSort} ${ui.sort}`}><span>Sort by</span> <select aria-label="Sort by" value={sort} onChange={event => setSort(event.target.value as SearchSort)}><option value="relevance">Relevance</option><option value="release-desc">Newest first</option><option value="release-asc">Oldest first</option></select></label>
    </div>
    <div data-search-content className={`${mobile.historyStatus} ${ui.desktopOnly}`} aria-live="polite">
      {history.loading ? "Loading recent searches…" : history.pending ? "Saving recent searches…" : history.message}
      {history.message && !history.pending && !history.loading ? <button type="button" onClick={() => { void historyClient.current?.load(); }}>Reload recent searches</button> : null}
    </div>
    <MobileSearch query={wanted} items={visible} playlists={playlists} popularTitles={popularTitles} history={history} searching={searching} hasMore={answered && outcome.nextOffset !== null} fullResults={fullResults} scope={scope} sort={sort}
      onSubmit={submit} onShowAll={showAll} onSort={setSort}
      onForget={removeRecent} onClearAll={() => { void historyClient.current?.forgetAll(); }} onReload={() => { void historyClient.current?.load(); }} onRemember={remember} />
    {wanted.length < MIN_QUERY ? <div data-search-content className={`${mobile.searchSuggestions} ${ui.desktopOnly}`}>{recent.length ? <><h2>Recently searched</h2><div className={mobile.list}>{recent.map((name) => <div className={mobile.item} key={name}><button className={mobile.recentQuery} type="button" onClick={() => setQuery(name)}><MobileIcon name="search" />{name}</button><button className={mobile.rowAction} type="button" aria-label={`Forget search ${name}`} onClick={() => removeRecent(name)}><MobileIcon name="close" /></button></div>)}</div></> : null}{suggestions.length ? <><h2>Popular titles</h2><div className={mobile.filters}>{suggestions.map((name) => <button key={name} type="button" onClick={() => { setQuery(name); remember(name); }}>{name}</button>)}</div></> : null}{!recent.length ? <p className={mobile.message}>Search movies and TV shows by title.</p> : null}</div> : null}
    <div className={styles.searchResults} aria-live="polite" aria-busy={searching} onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest("a")) remember(wanted); }}>
      {message ? <p data-search-content className={styles.searchMessage}>{message} <button type="button" onClick={() => searchClient.current?.retry()}>Retry</button></p> : null}
      {!message && ready && !visible.length && !playlists.length ? <p className={styles.searchMessage}>Nothing matched “{wanted}”. Try fewer words.</p> : null}
      <div className={ui.desktopOnly}><PlaylistSearchResults playlists={playlists} onSelect={() => remember(wanted)} /></div>
      {visible.length ? <div data-search-content className={`${ui.resultsGrid} ${fullResults ? ui.gridVisible : ""}`}><CardGrid items={visible} /></div> : null}
      {answered && (outcome.nextOffset !== null || outcome.loading || visible.length > 0) ? <div ref={sentinel} className={`${styles.searchPagination} ${ui.continuation} ${fullResults ? ui.gridVisible : ""}`} data-search-content>
        {outcome.loading ? <span>Loading results…</span> : outcome.nextOffset !== null ? <button type="button" disabled={!!message} onClick={() => searchClient.current?.loadMore()}>Load more results</button> : <span>End of results · {visible.length} titles</span>}
      </div> : null}
    </div>
    <p className={ui.attribution} data-search-content>Metadata provided by TheTVDB</p>
    <div data-search-content><MobileBottomNav section="home" /></div>
  </div>;
}
