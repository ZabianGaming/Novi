"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { syncPlaybackHistory } from "../playback-history";
import { installBrowseFocus } from "./browse-focus";
import { TvIcon } from "./icons";
import foundation from "./foundation.module.css";
export function TvTitleNavigation({owner,identity,children}: {owner:string;identity:string;children:ReactNode}) {
  const root = useRef<HTMLDivElement>(null),router=useRouter();
  useEffect(() => {
    const element = root.current; if (!element) return;
    let alive = true;
    element.setAttribute('data-tv-focus-pending','true');
    const position = installBrowseFocus(element,owner,window,{restoreSaved:true,entryFocus:false,ready:()=>Boolean(element.querySelector('[data-tv-title][data-tv-history-ready="true"]')),onReady(restored){
      if (restored) element.setAttribute('data-tv-focus-restored','true');
      element.removeAttribute('data-tv-focus-pending');
    }});
    const closed = () => {
      position.save(); const route = location.href;
      void syncPlaybackHistory().catch(() => undefined).finally(() => { if (alive && route === location.href) router.refresh(); });
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const details = document.activeElement?.closest('details[open]');
      if (details && element.contains(details)) { event.preventDefault();details.removeAttribute('open');details.querySelector('summary')?.focus(); }
    };
    window.addEventListener('novi:tv-title-playback-closed',closed);window.addEventListener('keydown',escape);
    return () => { alive = false;position.dispose();window.removeEventListener('novi:tv-title-playback-closed',closed);window.removeEventListener('keydown',escape); };
  },[owner,identity,router]);
  return <div ref={root} data-tv-title-screen={identity}>{children}</div>;
}
export function TvTitleBack({fallback}: {fallback:string}) {
  return <Link prefetch={false} className={foundation.button} data-tv-key="back" href={fallback} onClick={event => {
    try {
      const navigation=window.performance?.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming|undefined;
      const initial=navigation?.name?new URL(navigation.name):null;
      const clientNavigation=initial?.origin===location.origin&&/^\/tv(?:\/|$)/.test(initial.pathname)&&initial.pathname+initial.search!==location.pathname+location.search;
      let fromTv=false;try{const previous=new URL(document.referrer);fromTv=previous.origin===location.origin&&/^\/tv(?:\/|$)/.test(previous.pathname);}catch{/* Direct entry has no referrer. */}
      if(history.length>1&&(fromTv||clientNavigation)){event.preventDefault();history.back();}
    }catch{/* Direct entry uses the explicit browsing destination. */}
  }}><span className={foundation.icon}><TvIcon name="arrowLeft" /></span>Back</Link>;
}
