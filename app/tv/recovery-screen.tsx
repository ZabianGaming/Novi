"use client";
import { useEffect, useRef, useState } from "react";
import { TvButton, TvDialog } from "./controls";
import foundation from "./foundation.module.css";
import styles from "./secondary.module.css";

export function TvExitPrompt({onClose}: {onClose:()=>void}) {
  return <div className={`${foundation.theme} ${styles.dialogTheme}`}><TvDialog initialFocus="close" title="Exit Novi?" onClose={onClose}><p>Return to your TV’s home screen. Your saved watch progress stays in Novi.</p><TvButton primary icon="close" onClick={()=>window.close()}>Exit Novi</TvButton></TvDialog></div>;
}

export function TvRecoveryScreen({kind="error"}: {kind?:"error"|"missing"|"loading"}) {
  const root=useRef<HTMLElement>(null), [exit,setExit]=useState(false), [installed,setInstalled]=useState(false);
  useEffect(()=>{
    root.current?.querySelector<HTMLElement>('button,a[href]')?.focus({preventScroll:true});
    const frame=requestAnimationFrame(()=>setInstalled(document.documentElement.dataset.noviWebosApp==="true"));
    return ()=>cancelAnimationFrame(frame);
  },[]);
  const title=kind==="missing" ? "This title isn’t available" : kind==="loading" ? "Loading Novi…" : "This TV page couldn’t load";
  return <main ref={root} className={`${foundation.theme} ${styles.recovery}`}><section><h1>{title}</h1><p role={kind==="loading" ? "status" : undefined}>{kind==="missing" ? "The title may have moved or its details may be unavailable. Return to Home or search for another title." : kind==="loading" ? "Please wait while this page opens. You can return to Home at any time." : "Check the TV’s internet connection, then try again. Your saved library and watch progress remain in Novi."}</p><div className={styles.actions} data-tv-region="recovery-actions">{kind==="error" ? <TvButton primary icon="forward" onClick={()=>window.location.reload()}>Try again</TvButton> : null}<a className={foundation.button} href="/tv">Home</a>{kind==="missing" ? <a className={foundation.button} href="/tv?view=search">Search</a> : null}{installed ? <TvButton icon="close" onClick={()=>setExit(true)}>Exit Novi</TvButton> : null}</div></section>{exit ? <TvExitPrompt onClose={()=>setExit(false)}/> : null}</main>;
}
