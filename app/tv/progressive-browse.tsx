"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clearTvHomeCache, readTvHomeCache, saveTvHomeSection, tvBrowseRefreshEvent, tvSessionStorage } from "./home-cache";
import { TvBrowse, type TvBrowseProps } from "./browse";
import { createTvBrowseLoader } from "./progressive-loader";
import { browseSections, initialRails, type BrowseSection, type BrowseSectionData, type BrowseView } from "./progressive-model";
import { captureProgressiveFocus, restoreProgressiveFocus, type ProgressiveFocus } from "./progressive-focus";

type SectionState={status:"loading"|"ready"|"error";hadError?:boolean;data?:BrowseSectionData};
export function TvProgressiveBrowse({owner,view,offset=0}:{owner:string;view:BrowseView;offset?:number}){
  const [sections,setSections]=useState<Partial<Record<BrowseSection,SectionState>>>(()=>{const state:Partial<Record<BrowseSection,SectionState>>={};for(const section of browseSections(view))state[section]={status:"loading"};return state;});
  const root=useRef<HTMLDivElement>(null),loader=useRef<ReturnType<typeof createTvBrowseLoader>|null>(null),epoch=useRef(0),anchor=useRef<ProgressiveFocus|null>(null);
  useLayoutEffect(()=>{
    if(view!=="home")return;
    const cached=readTvHomeCache(tvSessionStorage(),owner);
    if(Object.keys(cached).length){
      // Hydrate the server shell first, then restore session presentation before paint.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSections(previous=>{const next={...previous};for(const id of browseSections(view))if(cached[id])next[id]={status:"loading",data:cached[id]};return next;});
    }
  },[owner,view]);
  useLayoutEffect(()=>{if(root.current)restoreProgressiveFocus(anchor.current,root.current,epoch.current);anchor.current=null;},[sections]);
  useEffect(()=>{
    const changed=()=>{epoch.current++;};document.addEventListener("keydown",changed,true);document.addEventListener("pointerdown",changed,true);document.addEventListener("wheel",changed,true);
    const update=(section:BrowseSection,apply:(previous:SectionState|undefined)=>SectionState)=>{
      if(root.current&&(!anchor.current||anchor.current.epoch!==epoch.current))anchor.current=captureProgressiveFocus(root.current,epoch.current);
      setSections(previous=>({...previous,[section]:apply(previous[section])}));
    };
    const start=()=>createTvBrowseLoader({owner,view,offset,
      onLoading:section=>update(section,previous=>({...previous,status:"loading",hadError:previous?.hadError||previous?.status==="error"})),
      onData:data=>{if(view==="home")saveTvHomeSection(tvSessionStorage(),owner,data);update(data.section,()=>({status:"ready",data}));},
      onError:section=>update(section,previous=>({...previous,status:"error",hadError:true})),
      onAccountChanged:status=>{clearTvHomeCache(tvSessionStorage());setSections({});if(status===401)location.replace(`/login?returnTo=${encodeURIComponent(location.pathname+location.search)}`);else location.reload();},
    });let current=start();loader.current=current;current.start();
    const refresh=(event:Event)=>{event.preventDefault();current.dispose();current=start();loader.current=current;current.start();};window.addEventListener(tvBrowseRefreshEvent,refresh);
    return ()=>{window.removeEventListener(tvBrowseRefreshEvent,refresh);current.dispose();loader.current=null;document.removeEventListener("keydown",changed,true);document.removeEventListener("pointerdown",changed,true);document.removeEventListener("wheel",changed,true);};
  },[owner,view,offset]);
  const pending=browseSections(view).some(section=>sections[section]?.status==="loading"),railStates:NonNullable<TvBrowseProps["railStates"]>={};
  const rails=initialRails(view).map(rail=>{
    const section=rail.id==="continue"?"continue":rail.id==="watchlist"?"watchlist":"discovery",state=sections[section];
    if(rail.id!=="releases"||state?.status==="loading")railStates[rail.id]={loading:state?.status==="loading",error:state?.status==="error"||state?.hadError&&state.status==="loading"?`${section==="continue"?"Continue Watching":section==="watchlist"?"Your Watchlist":"Discovery"} couldn’t load. Check your connection and try again.`:undefined};
    return state?.data?.rails?.find(item=>item.id===rail.id)||rail;
  });
  const saved=sections.watchlist,gridError=view==="watchlist"&&(saved?.status==="error"||Boolean(saved?.hadError&&pending));
  const notice=gridError?"Your Watchlist couldn’t load. Check your connection and try again.":Object.values(sections).map(section=>section?.data?.notice).filter(Boolean).join(" ");
  return <div ref={root}><TvBrowse owner={owner} featured={view==="home"?(sections.discovery?.data?.featured||[]):undefined} heading={{home:"Home",movie:"Movies",series:"Shows",watchlist:"Watchlist"}[view]} rails={rails} grid={view==="watchlist"?(saved?.data?.grid||{items:[],offset,total:0}):undefined} loading={pending} railStates={railStates} artwork={sections.artwork?.data?.artwork} notice={notice||undefined} error={Boolean(gridError)} onRetry={id=>loader.current?.retry(id==="continue"?"continue":id==="watchlist"?"watchlist":"discovery")}/></div>;
}
