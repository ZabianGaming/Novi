"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlaybackLauncher } from "../watch/playback-launcher";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "../acquisition-client";
import { playbackHref } from "../playback-history";
import { TvButton, TvStatus } from "./controls";
import { clearTvHomeCache,readTvFeatureArt,saveTvFeatureArt,tvSessionStorage } from "./home-cache";
import { browseKey, type BrowseItem } from "./browse-model";
import { TvArtwork } from "./artwork";
import { TvIcon } from "./icons";
import foundation from "./foundation.module.css";
import styles from "./cinematic.module.css";

function leaveTvSession(status:number){
  clearTvHomeCache(tvSessionStorage());
  if(status===401)location.replace(`/login?returnTo=${encodeURIComponent(location.pathname+location.search)}`);
  else location.reload();
}

/** Catalog-only slides: browsing personal rows never changes the featured title. */
export function TvFeaturedCarousel({owner,items}:{owner:string;items:BrowseItem[]}) {
  const choices=useMemo(()=>items.slice(0,8),[items]), [index,setIndex]=useState(0), [paused,setPaused]=useState(false);
  const launcher=usePlaybackLauncher(),lock=useRef(false),request=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState<string|null>(null);
  const [art,setArt]=useState<Record<string,string|null>>(()=>readTvFeatureArt(tvSessionStorage(),owner));
  const root=useRef<HTMLElement>(null), hovered=useRef(false), cache=useRef<Record<string,string|null>>(art);
  const current=index%choices.length, item=choices[current], key=browseKey(item);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(()=>{if(busy&&!document.querySelector('dialog[open],[aria-modal="true"]'))root.current?.querySelector<HTMLElement>('[data-feature-cancel]')?.focus();},[busy]);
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
      if(response.status===401||response.status===409){leaveTvSession(response.status);return;}
      if(!response.ok)throw new Error("Artwork unavailable");
      const data=await response.json() as {userId?:unknown;artwork?:{key?:unknown;src?:unknown}|null};
      if(controller.signal.aborted)return;
      if(!data||data.userId!==owner){leaveTvSession(409);return;}
      const src=data.artwork?.key===key&&typeof data.artwork.src==="string"?data.artwork.src:null;
      cache.current[key]=src;saveTvFeatureArt(tvSessionStorage(),owner,key,src);setArt(previous=>({...previous,[key]:src}));
    }).catch(()=>{if(!controller.signal.aborted){cache.current[key]=null;setArt(previous=>({...previous,[key]:null}));}}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort();};
  },[key,owner,item.mediaType,item.tvdbId]);
  useEffect(()=>{
    if(paused||busy||choices.length<2)return;
    const timer=setInterval(()=>{
      const element=root.current, box=element?.getBoundingClientRect();
      if(!element||!box||box.top<0||box.bottom>innerHeight||document.hidden||hovered.current||element.contains(document.activeElement)||document.querySelector('dialog[open],[aria-modal="true"]')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      const next=(index+1)%choices.length;setIndex(next);try{sessionStorage.setItem(storageKey,browseKey(choices[next]));}catch{/* Storage is optional. */}
    },20000);
    return ()=>clearInterval(timer);
  },[paused,busy,choices,index,storageKey]);
  const change=(step:number)=>{if(busy)return;setPaused(true);select((current+step+choices.length)%choices.length);};
  async function play(){
    if(lock.current||!launcher)return;
    lock.current=true;setBusy(true);setPaused(true);setMessage('Loading playback details…');
    const controller=new AbortController();request.current=controller;
    try{
      // Prime the retained media element during the original button gesture.
      // The resolved delivery receives the fresh episode context through its href.
      const pendingContext=contextFor({...item,year:item.year??null},{kind:'title'});
      await launcher.launch(pendingContext,async(update,signal)=>{
        const abort=()=>controller.abort();
        signal.addEventListener('abort',abort,{once:true});
        let timedOut=false;
        const timer=setTimeout(()=>{timedOut=true;controller.abort();},20000);
        try{
          const response=await fetch('/api/v1/tv/play-target',{
            method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({expectedUserId:owner,mediaType:item.mediaType,tvdbId:item.tvdbId}),signal:controller.signal,
          });
          if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
          if(response.status===401){leaveTvSession(401);throw new Error('Sign in to play this title.');}
          if(response.status===409){leaveTvSession(409);throw new Error('The signed-in account changed.');}
          const payload=await response.json() as {userId?:string;title?:ActionTitle;target?:RequestTarget;detail?:string};
          if(!payload||typeof payload!=='object')throw new Error('Playback details were invalid. Try again.');
          if(!response.ok)throw new Error(payload.detail||'Playback could not start. Try again.');
          if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
          if(payload.userId!==owner){leaveTvSession(409);throw new Error('The signed-in account changed.');}
          if(payload.title?.mediaType!==item.mediaType||payload.title?.tvdbId!==item.tvdbId||!payload.target||(item.mediaType==='series'?payload.target.kind!=='episode'||!Number.isInteger(payload.target.seasonNumber)||!Number.isInteger(payload.target.episodeNumber):payload.target.kind!=='title'))throw new Error('Playback details were invalid. Try again.');
          clearTimeout(timer);
          const title=payload.title,target=payload.target,context=contextFor(title,target);
          return playbackHref(await acquireWatch(title,target,update,signal,{resume:true,directOnly:true}),context,{resume:true});
        }catch(error){
          if(timedOut)throw new Error('Playback details timed out. Try again.');
          throw error;
        }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
      },setMessage);
    }catch(error){
      if(request.current===controller)setMessage(error instanceof Error?error.message:'Playback could not start. Try again.');
    }finally{
      if(request.current===controller){setBusy(false);setMessage(previous=>previous==='Loading playback details…'?null:previous);request.current=null;lock.current=false;}
    }
  }
  return <section ref={root} className={styles.hero} data-tv-hero="" data-tv-region="browse-actions" aria-label="New and popular" aria-roledescription="carousel" onPointerEnter={()=>{hovered.current=true;}} onPointerLeave={()=>{hovered.current=false;}}>
    <div className={styles.art}><TvArtwork src={art[key]||item.imageUrl} fallbackSrc={item.imageUrl} contain={!art[key]} name={item.name} eager/></div>
    <div className={styles.copy} role="group" aria-roledescription="slide" aria-label={`${current+1} of ${choices.length}: ${item.name}`}>
      <p className={styles.eyebrow}>New &amp; popular</p><h2>{item.name}</h2>
      <p className={styles.metadata}>{[item.year,item.mediaType==='movie'?'Movie':'Series'].filter(Boolean).join(' · ')}</p>
      <p className={styles.overview}>{item.overview||'Discover this title, explore episodes and see playback options.'}</p>
      <div className={styles.featureActions}><TvButton className={styles.featureAction} icon="play" data-tv-key="play" data-tv-entry="" busy={busy} onClick={()=>void play()}>Play</TvButton><Link prefetch={false} className={`${foundation.button} ${styles.featureAction}`} href={item.href} data-tv-key="details">More Info</Link>{busy?<TvButton icon="close" data-tv-key="feature-cancel" data-feature-cancel="" onClick={()=>{request.current?.abort();request.current=null;launcher?.cancel();setBusy(false);lock.current=false;setMessage('Playback preparation cancelled.');}}>Cancel</TvButton>:null}</div>
      {message?<TvStatus>{message}</TvStatus>:null}
    </div>
    {choices.length>1?<div className={styles.controls} data-tv-secondary="">
      <button className={foundation.button} disabled={busy} type="button" aria-label="Previous featured title" data-tv-key="feature-previous" onClick={()=>change(-1)}><TvIcon name="arrowLeft"/></button>
      <span className={styles.count} aria-live={paused?'polite':'off'}>{current+1} / {choices.length}</span>
      <button className={foundation.button} disabled={busy} type="button" aria-label="Next featured title" data-tv-key="feature-next" onClick={()=>change(1)}><TvIcon name="arrowRight"/></button>
      <button className={foundation.button} disabled={busy} type="button" aria-label={paused?'Resume featured rotation':'Pause featured rotation'} aria-pressed={paused} data-tv-key="feature-pause" onClick={()=>setPaused(!paused)}><TvIcon name={paused?'play':'pause'}/></button>
    </div>:null}
  </section>;
}
