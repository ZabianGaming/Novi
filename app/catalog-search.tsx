"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { CardGrid } from "./catalog-card";
import styles from "./content-browser.module.css";
import mobile from "./mobile.module.css";
import { MobileIcon } from "./mobile-icon";
import { accountStorageKey } from "@/modules/accounts/client";
import { recentSearches } from "./search-history";
import { MobileBottomNav } from "./catalog-header";

const DEBOUNCE_MS = 300;
const MIN_QUERY = 2;
const MAX_QUERY = 120;

export type SearchScope = "all" | "series" | "movie";
const SCOPES: Array<{ value: SearchScope; label: string }> = [{ value: "all", label: "All" }, { value: "movie", label: "Movies" }, { value: "series", label: "TV Shows" }];

/** The catalog search overlay: types are answered as you type, and the provider does the fuzzy work. */
export function CatalogSearch({ scope: initialScope, onClose, suggestions = [] }: { scope: SearchScope; onClose: () => void; suggestions?: string[] }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [outcome, setOutcome] = useState<{ request: string; items: CatalogItem[]; message: string | null }>({ request: "", items: [], message: null });
  const input = useRef<HTMLInputElement>(null);
  const [recent, setRecent] = useState<string[]>([]);
  function remember(value: string) { const next = recentSearches(recent, value); setRecent(next); try { localStorage.setItem(accountStorageKey("search-history:v1"), JSON.stringify(next)); } catch { /* Search remains usable without browser storage. */ } }
  function removeRecent(value: string) { const next = recent.filter((entry) => entry !== value); setRecent(next); try { localStorage.setItem(accountStorageKey("search-history:v1"), JSON.stringify(next)); } catch { /* Optional local history. */ } }
  const wanted = query.trim().slice(0, MAX_QUERY);
  const requestKey = `${scope}:${wanted}`;
  const answered = outcome.request === requestKey;
  const searching = wanted.length >= MIN_QUERY && !answered;

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { const frame = requestAnimationFrame(() => { try { setRecent(recentSearches(JSON.parse(localStorage.getItem(accountStorageKey("search-history:v1")) || "[]"))); } catch { /* Optional local history. */ } }); return () => cancelAnimationFrame(frame); }, []);

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  useEffect(() => {
    if (wanted.length < MIN_QUERY || answered) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(wanted)}&type=${scope}`, { signal: controller.signal })
        .then(async (response) => {
          const payload = await response.json() as { data?: CatalogItem[]; detail?: string };
          if (!response.ok) throw new Error(payload.detail || "Search is unavailable.");
          setOutcome({ request: requestKey, items: payload.data ?? [], message: null });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setOutcome({ request: requestKey, items: [], message: error instanceof Error ? error.message : "Search is unavailable." });
        });
    }, DEBOUNCE_MS);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [answered, requestKey, scope, wanted]);

  const message = answered ? outcome.message : null;
  const visible = useMemo(() => {
    const results = answered ? outcome.items : [];
    return scope === "all" ? results : results.filter((item) => item.mediaType === scope);
  }, [answered, outcome.items, scope]);
  const ready = wanted.length >= MIN_QUERY && !searching;

  return <div className={`${styles.searchLayer} ${mobile.searchScreen}`} role="dialog" aria-modal="true" aria-label="Search catalog">
    <div className={styles.searchTop}>
      <div className={styles.searchForm}>
        <MobileIcon name="search" />
        <label className={styles.srOnly} htmlFor="catalog-search">Search catalog</label>
        <input id="catalog-search" ref={input} name="query" type="search" autoComplete="off" maxLength={MAX_QUERY} placeholder="Search for a title…" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") remember(wanted); }} />
        {searching ? <em className={styles.searchBusy}>Searching…</em> : null}
      </div>
      <button className={styles.closeSearch} type="button" onClick={onClose} aria-label="Close search"><MobileIcon name="close" /></button>
    </div>
    <div className={styles.searchChips} role="group" aria-label="Filter results by type">
      {SCOPES.map((option) => <button key={option.value} type="button" className={scope === option.value ? styles.chipActive : styles.chip} aria-pressed={scope === option.value} onClick={() => setScope(option.value)}>{option.label}</button>)}
    </div>
    {wanted.length < MIN_QUERY ? <div className={mobile.searchSuggestions}>{suggestions.length ? <><h2>Popular titles</h2><div className={mobile.filters}>{suggestions.map((name) => <button key={name} type="button" onClick={() => { setQuery(name); remember(name); }}>{name}</button>)}</div></> : null}{recent.length ? <><h2>Recently searched</h2><div className={mobile.list}>{recent.map((name) => <div className={mobile.item} key={name}><button className={mobile.recentQuery} type="button" onClick={() => setQuery(name)}><MobileIcon name="search" />{name}</button><button className={mobile.rowAction} type="button" aria-label={`Forget search ${name}`} onClick={() => removeRecent(name)}><MobileIcon name="close" /></button></div>)}</div></> : <p className={mobile.message}>Search movies and TV shows by title.</p>}</div> : null}
    <div className={styles.searchResults} aria-live="polite" aria-busy={searching} onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest("a")) remember(wanted); }}>
      {message ? <p className={styles.searchMessage}>{message}</p> : null}
      {!message && ready && !visible.length ? <p className={styles.searchMessage}>Nothing matched “{wanted}”. Try fewer words.</p> : null}
      {visible.length ? <CardGrid items={visible} /> : null}
    </div>
    <MobileBottomNav section="home" />
  </div>;
}
