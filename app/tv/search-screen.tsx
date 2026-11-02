"use client";
import { useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { TvButton, TvStatus } from "./controls";
import { TvCard } from "./interface-shell";
import { TvSecondaryNavigation } from "./secondary-navigation";
import { searchHref } from "./secondary-model";
import { installSearchKeys } from "./search-navigation";
import foundation from "./foundation.module.css";
import layout from "./interface.module.css";
import styles from "./secondary.module.css";

export function TvSearchScreen({owner,query,offset,items,next,error}: {owner:string;query:string;offset:number;items:CatalogItem[];next:number|null;error:string}) {
  const [value,setValue] = useState(query), [working,setWorking] = useState(false);
  const lock = useRef(false), input = useRef<HTMLInputElement>(null);
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(root.current)return installSearchKeys(root.current);},[query,offset]);
  return <TvSecondaryNavigation owner={owner} identity={`search:${query}:${offset}`}><div ref={root} className={styles.screen}>
    <h1>Search</h1><p className={styles.lead}>Find a movie or show. Choose the title field to open your TV keyboard.</p>
    <form action="/tv" method="get" className={styles.search} aria-busy={working} onSubmit={event => { if(lock.current){event.preventDefault();return;}lock.current=true;setWorking(true); }}>
      <input type="hidden" name="view" value="search" />
      <label htmlFor="tv-search">Movie or show title</label><div className={styles.searchRow} data-tv-region="search-actions">
        <input ref={input} id="tv-search" name="q" type="search" minLength={2} maxLength={120} value={value} onChange={event=>setValue(event.target.value)} onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.currentTarget.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();}}} required data-tv-arrow-exit="" autoComplete="off" enterKeyHint="search" />
        <TvButton primary icon="search" type="submit" data-tv-key="submit" data-tv-entry={!items.length && !error ? "" : undefined} aria-busy={working}>{working ? "Searching…" : "Search"}</TvButton>
        <TvButton icon="close" data-tv-key="clear" disabled={!value || working} onClick={()=>{setValue("");input.current?.focus();}}>Clear</TvButton>
      </div><p>Enter at least two characters. Search runs only when you submit.</p>
    </form>
    {working ? <TvStatus>Searching for “{value.trim()}”…</TvStatus> : null}
    {error ? <><TvStatus error>{error}</TvStatus><div data-tv-region="search-retry"><a className={foundation.button} data-tv-key="retry" data-tv-entry="" href={searchHref(query,offset)}>Try search again</a></div></> : query.length >= 2 ? <section aria-label="Search results"><h2>Results for “{query}”</h2>{items.length ? <><p>{offset + 1}–{offset + items.length} · Select a title for details and playback.</p><div className={layout.grid} data-tv-grid="search">{items.map((item,index)=><TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} entry={index===0} />)}</div></> : <TvStatus>No matching titles found. Try a different title or check the spelling.</TvStatus>}
      <nav className={styles.paging} aria-label="Search result pages" data-tv-region="search-pages">{offset > 0 ? <a className={foundation.button} data-tv-key="previous" href={searchHref(query,Math.max(0,offset-36))}>Previous results</a> : null}{next !== null ? <a className={foundation.button} data-tv-key="next" href={searchHref(query,next)}>Next results</a> : null}</nav>
    </section> : null}
  </div></TvSecondaryNavigation>;
}
