"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { CardGrid } from "./catalog-card";
import styles from "./content-browser.module.css";

const DEBOUNCE_MS = 300;
const MIN_QUERY = 2;
const MAX_QUERY = 120;

export type SearchScope = "all" | "series" | "movie";
const SCOPES: Array<{ value: SearchScope; label: string }> = [{ value: "all", label: "All" }, { value: "movie", label: "Movies" }, { value: "series", label: "TV Shows" }];

/** The catalog search overlay: types are answered as you type, and the provider does the fuzzy work. */
export function CatalogSearch({ scope: initialScope, onClose }: { scope: SearchScope; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [outcome, setOutcome] = useState<{ request: string; items: CatalogItem[]; message: string | null }>({ request: "", items: [], message: null });
  const input = useRef<HTMLInputElement>(null);
  const wanted = query.trim().slice(0, MAX_QUERY);
  const requestKey = `${scope}:${wanted}`;
  const answered = outcome.request === requestKey;
  const searching = wanted.length >= MIN_QUERY && !answered;

  useEffect(() => { input.current?.focus(); }, []);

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

  return <div className={styles.searchLayer} role="dialog" aria-modal="true" aria-label="Search catalog">
    <div className={styles.searchTop}>
      <div className={styles.searchForm}>
        <span aria-hidden="true">⌕</span>
        <label className={styles.srOnly} htmlFor="catalog-search">Search catalog</label>
        <input id="catalog-search" ref={input} name="query" type="search" autoComplete="off" maxLength={MAX_QUERY} placeholder="Titles, movies, and series" value={query} onChange={(event) => setQuery(event.target.value)} />
        {searching ? <em className={styles.searchBusy}>Searching…</em> : null}
      </div>
      <button className={styles.closeSearch} type="button" onClick={onClose} aria-label="Close search">×</button>
    </div>
    <div className={styles.searchChips} role="group" aria-label="Filter results by type">
      {SCOPES.map((option) => <button key={option.value} type="button" className={scope === option.value ? styles.chipActive : styles.chip} aria-pressed={scope === option.value} onClick={() => setScope(option.value)}>{option.label}</button>)}
    </div>
    <div className={styles.searchResults} aria-live="polite" aria-busy={searching}>
      {message ? <p className={styles.searchMessage}>{message}</p> : null}
      {!message && ready && !visible.length ? <p className={styles.searchMessage}>Nothing matched “{wanted}”. Try fewer words.</p> : null}
      {visible.length ? <CardGrid items={visible} /> : null}
    </div>
  </div>;
}
