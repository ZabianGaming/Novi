"use client";

import { useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { searchPage, type SearchSort } from "@/modules/discovery/search-page";
import { catalogCompletions } from "./catalog-search-view";
import type { SearchScope } from "./catalog-search";
import type { SearchHistoryState } from "./search-history-client";
import { cardKey, titleHref } from "./catalog-card";
import { MobileIcon } from "./mobile-icon";
import ui from "./catalog-search.module.css";
import type { PlaylistSummary } from "@/modules/playlists/store";
import { PlaylistSearchResults } from "./playlist-search-results";
import { AppLink } from "./app-link";

interface Props {
  query: string; items: CatalogItem[]; playlists: PlaylistSummary[]; popularTitles: CatalogItem[]; history: SearchHistoryState;
  searching: boolean; hasMore: boolean; fullResults: boolean; scope: SearchScope; sort: SearchSort;
  onSubmit: (query: string) => void; onShowAll: () => void; onSort: (sort: SearchSort) => void;
  onForget: (query: string) => void; onClearAll: () => void; onReload: () => void; onRemember: (query: string) => void;
}

export function MobileSearch({ query, items, playlists, popularTitles, history, searching, hasMore, fullResults, scope, sort, onSubmit, onShowAll, onSort, onForget, onClearAll, onReload, onRemember }: Props) {
  const [expandedPopular, setExpandedPopular] = useState(false);
  const popular = searchPage([...new Map(popularTitles.filter(item => scope === "all" || item.mediaType === scope).map(item => [cardKey(item), item])).values()], sort, 0, 12).data;
  const completions = catalogCompletions(query, [...history.queries, ...popularTitles.map(item => item.name), ...items.map(item => item.name)]);
  return <div className={ui.mobileOnly} data-search-content aria-live="polite" aria-busy={searching}>
    {query.length < 2 ? <>
      <section aria-labelledby="search-recent"><div className={ui.sectionHeading}><h2 id="search-recent">Recently searched</h2>{history.queries.length ? <button type="button" disabled={!!history.pending || history.loading} onClick={onClearAll}>Clear all</button> : null}</div>
        {history.queries.length ? <ul className={ui.recentList}>{history.queries.map(name => <li key={name}><button className={ui.recentQuery} type="button" onClick={() => onSubmit(name)}><MobileIcon name="clock" /><span>{name}</span></button><button className={ui.removeRecent} type="button" disabled={!!history.pending} aria-label={`Forget search ${name}`} onClick={() => onForget(name)}><MobileIcon name="close" /></button></li>)}</ul> : !history.loading && !history.message ? <p className={ui.emptyHistory}>Your recent searches will appear here.</p> : null}
        {history.loading || history.pending || history.message ? <div className={ui.historyStatus} aria-live="polite">{history.loading ? "Loading recent searches…" : history.pending ? "Updating recent searches…" : history.message}{history.message && !history.pending && !history.loading ? <button type="button" onClick={onReload}>Retry</button> : null}</div> : null}
      </section>
      {popular.length ? <section aria-labelledby="search-popular"><div className={ui.sectionHeading}><h2 id="search-popular">Popular titles</h2><button type="button" aria-expanded={expandedPopular} onClick={() => setExpandedPopular(!expandedPopular)}>{expandedPopular ? "Show less" : "See all"}<MobileIcon name="chevron" /></button></div>
        <div className={expandedPopular ? ui.popularGrid : ui.popularRail}>{popular.map(item => <AppLink className={ui.popularTile} href={titleHref(item)} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }} key={cardKey(item)} onClick={() => onRemember(item.name)}><SearchPoster item={item} /><strong>{item.name}</strong><small>{item.year || "Year unknown"} · {item.mediaType === "movie" ? "Movie" : "TV Show"}</small></AppLink>)}</div>
      </section> : null}
    </> : !fullResults ? <>
      <ul className={ui.completions} aria-label="Search suggestions">{completions.map(name => <li key={name}><button type="button" onClick={() => onSubmit(name)}><MobileIcon name="search" /><span>{name}</span><span className={ui.completionArrow} aria-hidden="true">↖</span></button></li>)}</ul>
      <div className={ui.sectionHeading}><h2>Top results</h2>{items.length || playlists.length ? <button type="button" onClick={onShowAll}>See all<MobileIcon name="chevron" /></button> : null}</div>
      <PlaylistSearchResults playlists={playlists} onSelect={() => onRemember(query)} />
      {searching && !items.length ? <SearchSkeleton rows /> : <div className={ui.topResults}>{items.slice(0, 4).map(item => <AppLink href={titleHref(item)} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }} key={cardKey(item)} onClick={() => onRemember(query)}><SearchPoster item={item} /><span><strong>{item.name}</strong><small>{item.year || "Year unknown"} · {item.mediaType === "movie" ? "Movie" : "TV Show"}</small></span><MobileIcon name="chevron" /></AppLink>)}</div>}
    </> : <>
      <div className={ui.sectionHeading}><h2>Results <span aria-label={`${items.length} results loaded`}>({items.length}{hasMore ? "+" : ""})</span></h2><label className={ui.sortMenu}><MobileIcon name="sort" /><span>Sort By</span><select aria-label="Sort By" value={sort} onChange={event => onSort(event.target.value as SearchSort)}><option value="relevance">Relevance</option><option value="release-desc">Newest first</option><option value="release-asc">Oldest first</option></select></label></div>
      <PlaylistSearchResults playlists={playlists} onSelect={() => onRemember(query)} />
      {searching && !items.length ? <SearchSkeleton /> : null}
    </>}
  </div>;
}

function SearchPoster({ item }: { item: CatalogItem }) {
  return <span className={ui.poster}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span aria-hidden="true">{item.name.slice(0, 1)}</span>}</span>;
}

function SearchSkeleton({ rows = false }: { rows?: boolean }) {
  return <div className={rows ? ui.skeletonRows : ui.skeletonGrid} role="status" aria-label="Loading search results">{Array.from({ length: rows ? 4 : 9 }, (_, index) => <div key={index} aria-hidden="true"><i /><span><b /><em /></span></div>)}</div>;
}
