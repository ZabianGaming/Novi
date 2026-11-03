"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { refreshTvBrowse } from "./home-cache";
import { PlaybackLauncherProvider, usePlaybackLauncher } from "../watch/playback-launcher";
import { acquireWatch, contextFor } from "../acquisition-client";
import { playbackHref, syncPlaybackHistory } from "../playback-history";
import { TvCard, TvRail } from "./interface-shell";
import { TvArtwork } from "./artwork";
import { TvButton, TvStatus } from "./controls";
import { TvIcon } from "./icons";
import { browseKey, type BrowseItem, type BrowseRail } from "./browse-model";
import { installBrowseFocus, progressiveBrowseReady } from "./browse-focus";
import { TvFeaturedCarousel } from "./featured-carousel";
import { TvRailPlaceholder } from "./browse-placeholder";
import foundation from "./foundation.module.css";
import styles from "./browse.module.css";

export interface TvBrowseProps {
  owner: string; heading: string; rails: BrowseRail[];
  featured?: BrowseItem[];
  artwork?: { key: string; src: string } | null;
  grid?: { items: BrowseItem[]; offset: number; total: number };
  notice?: string; error?: boolean;
  loading?:boolean;
  railStates?:Record<string,{loading?:boolean;error?:string}>;
  onRetry?:(id:string)=>void;
}
export function TvBrowse(props: TvBrowseProps) {
  const root = useRef<HTMLDivElement>(null), position = useRef<ReturnType<typeof installBrowseFocus> | null>(null), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    if (root.current) {const element=root.current;position.current = installBrowseFocus(element,props.owner,window,{restoreSaved:true,ready:saved=>progressiveBrowseReady(element,saved)});}
    return () => { alive.current = false; position.current?.dispose(); };
  },[props.owner,props.heading]);
  const closed = useCallback(() => {
    position.current?.save();
    const route = location.href;
    void syncPlaybackHistory().catch(() => undefined).finally(() => { if (alive.current && location.href === route) if(!refreshTvBrowse())window.location.reload(); });
  },[]);
  const ready=Boolean(props.grid?.items.length||props.rails.some(rail=>rail.items.length)||props.error||Object.values(props.railStates||{}).some(state=>state.error));
  return <div ref={root} className={styles.browse} data-tv-browse="" data-tv-browse-ready={ready} data-tv-browse-complete={!props.loading}><PlaybackLauncherProvider onClosed={closed}><BrowseContent {...props} save={() => position.current?.save()} /></PlaybackLauncherProvider></div>;
}
function BrowseContent({ owner, featured, heading, rails, artwork, grid, notice, error, save, loading=false,railStates,onRetry }: TvBrowseProps & { save: () => void }) {
  const initial = grid?.items[0] || rails.find(rail => rail.items.length)?.items[0];
  const [chosen,setSelected] = useState<BrowseItem | undefined>(initial), [busy,setBusy] = useState(false), [removing,setRemoving] = useState(false), [message,setMessage] = useState<string | null>(null);
  const selected=chosen||initial;
  const lock = useRef(false), launcher = usePlaybackLauncher();
  async function play() {
    if (!selected?.play || !launcher || lock.current) return;
    lock.current = true; setBusy(true); setMessage(null); save();
    const {title,target} = selected.play, context = contextFor(title,target);
    try { await launcher.launch(context, async (update,signal) => playbackHref(await acquireWatch(title,target,update,signal,{resume:true,directOnly:true}),context,{resume:true}),setMessage); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Playback failed. Try again."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function remove() {
    if (!selected || lock.current) return;
    lock.current = true; setRemoving(true); setMessage(null);
    try {
      const response = await fetch('/api/v1/watchlist',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({mediaType:selected.mediaType,mediaId:String(selected.tvdbId),title:selected.name,starred:false})});
      if (!response.ok) throw new Error('Could not remove this title. Try again.');
      // Record the old card index. If it disappears, restoration picks its neighbor.
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-grid="watchlist"] a[data-tv-key]'));
      cards.find(card => card.getAttribute('data-tv-key') === browseKey(selected))?.focus({preventScroll:true});
      save(); window.location.reload();
    } catch { setMessage('Could not remove this title. Check your connection and try again.'); }
    finally { lock.current = false; setRemoving(false); }
  }
  return <>
    <div className={featured!==undefined?styles.featuredHeading:styles.heading}><h1>{heading}</h1>{grid && !error && !loading ? <p>{grid.total} saved {grid.total === 1 ? 'title' : 'titles'}</p> : null}</div>
    {featured !== undefined ? featured.length ? <TvFeaturedCarousel key={owner} owner={owner} items={featured} /> : railStates?.trending?.loading ? <section className={styles.heroPlaceholder} role="status"><p>Loading your titles…</p></section> : null : selected ? <section className={styles.hero} aria-label="Selected title" data-tv-hero="" onPointerEnter={()=>setSelected(selected)}>
      <div className={styles.heroArt}><TvArtwork src={artwork?.key === browseKey(selected) ? artwork.src : selected.imageUrl} fallbackSrc={selected.imageUrl} name={selected.name} eager contain={artwork?.key !== browseKey(selected)} /></div>
      <div className={styles.heroCopy}><p className={styles.eyebrow}>{selected.play ? 'Continue watching' : grid ? 'Your Watchlist' : 'Explore'}</p><h2>{selected.name}</h2><p className={styles.meta}>{[selected.year,selected.mediaType === 'movie' ? 'Movie' : 'Series',selected.detail].filter(Boolean).join(' · ')}</p><p className={styles.overview}>{selected.overview || 'Open this title for details, episodes and playback options.'}</p><div className={styles.heroActions} data-tv-region="browse-actions">
        {selected.play ? <TvButton primary icon="play" busy={busy} data-tv-key="play" data-tv-entry="" onFocus={()=>setSelected(selected)} onClick={() => void play()}>{selected.play.label}{selected.play.target.kind === 'episode' ? ` · S${selected.play.target.seasonNumber} E${selected.play.target.episodeNumber}` : ''}</TvButton> : null}
        <a className={`${foundation.button} ${!selected.play ? foundation.primary : ''}`} data-tv-key="details" data-tv-entry={selected.play ? undefined : ''} href={selected.href} onFocus={()=>setSelected(selected)}><span className={foundation.icon}><TvIcon name="info" /></span>More info</a>
        {grid ? <TvButton icon="list" busy={removing} data-tv-key="remove" onClick={() => void remove()}>Remove from Watchlist</TvButton> : null}
        {busy ? <TvButton icon="close" data-tv-key="cancel" onClick={() => {launcher?.cancel();setMessage('Playback preparation cancelled.');}}>Cancel</TvButton> : null}
      </div></div>
    </section> : loading ? <section className={styles.heroPlaceholder} role="status"><p>Loading your titles…</p></section> : null}
    {message ? <div className={styles.notice}><TvStatus>{message}</TvStatus></div> : null}
    {notice ? <div className={styles.notice}><TvStatus error={error}>{notice}</TvStatus>{error ? <div data-tv-region="browse-retry"><TvButton icon="forward" data-tv-key="retry" data-tv-progressive-retry="watchlist" aria-busy={loading} aria-disabled={loading} onClick={() => {if(!loading){if(onRetry)onRetry("watchlist");else window.location.reload();}}}>{loading?"Retrying…":"Try again"}</TvButton></div> : null}</div> : null}
    {rails.filter(rail=>rail.items.length&&railStates?.[rail.id]?.error).map(rail=><div key={rail.id} className={styles.notice} data-tv-region={`refresh:${rail.id}`}><TvStatus error={!railStates?.[rail.id]?.loading}>{railStates?.[rail.id]?.error} Showing saved titles.</TvStatus><TvButton data-tv-key={`retry:${rail.id}`} aria-busy={railStates?.[rail.id]?.loading} aria-disabled={railStates?.[rail.id]?.loading} onClick={()=>{if(!railStates?.[rail.id]?.loading)onRetry?.(rail.id);}}>{railStates?.[rail.id]?.loading?'Refreshing…':`Refresh ${rail.title}`}</TvButton></div>)}
    {grid ? loading&&!grid.items.length ? <TvRailPlaceholder/> : grid.items.length ? <><div className={styles.grid} data-tv-grid="watchlist">{grid.items.map(item => <TvCard key={browseKey(item)} item={item} href={item.href} onFocus={() => setSelected(item)} onPointerEnter={() => setSelected(item)} />)}</div><div className={styles.pagination} data-tv-region="watchlist-pages"><p>{grid.offset + 1}–{Math.min(grid.offset + grid.items.length,grid.total)} of {grid.total}</p>{grid.offset > 0 ? <a className={foundation.button} data-tv-key="previous" href={`/tv?view=watchlist&offset=${Math.max(0,grid.offset - 30)}`}>Previous titles</a> : null}{grid.offset + 30 < grid.total ? <a className={foundation.button} data-tv-key="next" href={`/tv?view=watchlist&offset=${grid.offset + 30}`}>Next titles</a> : null}</div></> : !error ? <div className={styles.empty}><h2>Your Watchlist is empty</h2><p>Save a movie or show from its title screen to see it here.</p><a className={`${foundation.button} ${foundation.primary}`} data-tv-key="browse" data-tv-entry="" href="/tv">Explore titles</a></div> : null : rails.map(rail => rail.items.length||railStates?.[rail.id]?.loading||railStates?.[rail.id]?.error ? <TvRail key={rail.id} title={rail.title}>{rail.items.length ? rail.items.map(item => <TvCard key={browseKey(item)} item={item} href={item.href} detail={item.detail} progress={item.progress} onFocus={() => setSelected(item)} onPointerEnter={() => setSelected(item)} />) : <div className={styles.railFeedback} aria-busy={railStates?.[rail.id]?.loading}>{railStates?.[rail.id]?.error ? <><TvStatus error={!railStates[rail.id].loading}>{railStates[rail.id].loading?'Loading titles…':railStates[rail.id].error}</TvStatus><TvButton icon="forward" data-tv-key={`retry:${rail.id}`} data-tv-progressive-retry={rail.id} aria-busy={railStates[rail.id].loading} aria-disabled={railStates[rail.id].loading} onClick={()=>onRetry?.(rail.id)}>{railStates[rail.id].loading?'Retrying…':'Try again'}</TvButton></> : <><p role="status">Loading titles…</p><TvRailPlaceholder/></>}</div>}</TvRail> : null)}
    {!grid && !initial && !notice && !loading && !Object.values(railStates||{}).some(state=>state.error) ? <div className={styles.empty}><h2>No titles to show yet</h2><p>Search for a movie or show to get started.</p><a className={foundation.button} data-tv-key="search" data-tv-entry="" href="/tv?view=search">Search titles</a></div> : null}
  </>;
}
