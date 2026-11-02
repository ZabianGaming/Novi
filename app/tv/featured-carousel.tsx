"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { browseKey, type BrowseItem } from "./browse-model";
import { TvArtwork } from "./artwork";
import { TvIcon } from "./icons";
import foundation from "./foundation.module.css";
import styles from "./cinematic.module.css";

/** Catalog-only slides: browsing personal rows never changes the featured title. */
export function TvFeaturedCarousel({owner,items}:{owner:string;items:BrowseItem[]}) {
  const choices=useMemo(()=>items.slice(0,8),[items]), [index,setIndex]=useState(0), [paused,setPaused]=useState(false);
  const [art,setArt]=useState<Record<string,string|null>>({});
  const root=useRef<HTMLElement>(null), hovered=useRef(false), cache=useRef<Record<string,string|null>>({});
  const current=index%choices.length, item=choices[current], key=browseKey(item);
  const storageKey=`novi:tv-featured:v1:${owner}`;
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>{try{const saved=sessionStorage.getItem(storageKey),position=choices.findIndex(choice=>browseKey(choice)===saved);if(position>=0){setIndex(position);setPaused(true);}}catch{/* Storage is optional. */}});
    return ()=>cancelAnimationFrame(frame);
  },[choices,storageKey]);
  function select(position:number){setIndex(position);try{sessionStorage.setItem(storageKey,browseKey(choices[position]));}catch{/* Storage is optional. */}}
  useEffect(()=>{
    if(cache.current[key]!==undefined)return;
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),15000);
    const query=new URLSearchParams({view:"home",section:"artwork",expectedUserId:owner,mediaType:item.mediaType,tvdbId:String(item.tvdbId)});
    void fetch(`/api/v1/tv/browse?${query}`,{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(controller.signal.aborted)return;
      if(response.status===401){location.replace(`/login?returnTo=${encodeURIComponent(location.pathname+location.search)}`);return;}
      if(response.status===409){location.reload();return;}
      if(!response.ok)throw new Error("Artwork unavailable");
      const data=await response.json() as {userId?:unknown;artwork?:{key?:unknown;src?:unknown}|null};
      if(controller.signal.aborted)return;
      if(!data||data.userId!==owner){location.reload();return;}
      const src=data.artwork?.key===key&&typeof data.artwork.src==="string"?data.artwork.src:null;
      cache.current[key]=src;setArt(previous=>({...previous,[key]:src}));
    }).catch(()=>{if(!controller.signal.aborted){cache.current[key]=null;setArt(previous=>({...previous,[key]:null}));}}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort();};
  },[key,owner,item.mediaType,item.tvdbId]);
  useEffect(()=>{
    if(paused||choices.length<2)return;
    const timer=setInterval(()=>{
      const element=root.current, box=element?.getBoundingClientRect();
      if(!element||!box||box.top<0||box.bottom>innerHeight||document.hidden||hovered.current||element.contains(document.activeElement)||document.querySelector('dialog[open],[aria-modal="true"]')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      const next=(index+1)%choices.length;setIndex(next);try{sessionStorage.setItem(storageKey,browseKey(choices[next]));}catch{/* Storage is optional. */}
    },20000);
    return ()=>clearInterval(timer);
  },[paused,choices,index,storageKey]);
  const change=(step:number)=>{setPaused(true);select((current+step+choices.length)%choices.length);};
  return <section ref={root} className={styles.hero} data-tv-hero="" aria-label="New and popular" aria-roledescription="carousel" onPointerEnter={()=>{hovered.current=true;}} onPointerLeave={()=>{hovered.current=false;}}>
    <div className={styles.art}><TvArtwork src={art[key]||item.imageUrl} fallbackSrc={item.imageUrl} contain={!art[key]} name={item.name} eager/></div>
    <div className={styles.copy} role="group" aria-roledescription="slide" aria-label={`${current+1} of ${choices.length}: ${item.name}`}>
      <p className={styles.eyebrow}>New &amp; popular</p><h2>{item.name}</h2>
      <p className={styles.metadata}>{[item.year,item.mediaType==='movie'?'Movie':'Series'].filter(Boolean).join(' · ')}</p>
      <p className={styles.overview}>{item.overview||'Discover this title, explore episodes and see playback options.'}</p>
      <div data-tv-region="browse-actions"><a className={`${foundation.button} ${foundation.primary}`} href={item.href} data-tv-key="details" data-tv-entry=""><span className={foundation.icon}><TvIcon name="info"/></span>More info</a></div>
    </div>
    {choices.length>1?<div className={styles.controls} data-tv-region="featured-controls">
      <button className={foundation.button} type="button" aria-label="Previous featured title" data-tv-key="feature-previous" onClick={()=>change(-1)}><TvIcon name="arrowLeft"/></button>
      <span className={styles.count} aria-live={paused?'polite':'off'}>{current+1} / {choices.length}</span>
      <button className={foundation.button} type="button" aria-label="Next featured title" data-tv-key="feature-next" onClick={()=>change(1)}><TvIcon name="arrowRight"/></button>
      <button className={foundation.button} type="button" aria-label={paused?'Resume featured rotation':'Pause featured rotation'} aria-pressed={paused} data-tv-key="feature-pause" onClick={()=>setPaused(!paused)}><TvIcon name={paused?'play':'pause'}/></button>
    </div>:null}
  </section>;
}
