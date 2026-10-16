"use client";
import {useEffect,useState,useId,type FormEvent} from "react";
import type {PlaylistSummary} from "@/modules/playlists/store";
import {PlaylistDialog,playlistRequest} from "./dialog";
import styles from "./playlists.module.css";

export function PlaylistTransferButton({playlist,source,copy=false,onSaved}:{playlist:PlaylistSummary;source:"mine"|"public";copy?:boolean;onSaved?:(playlist:PlaylistSummary)=>void}) {
  const nameId=useId();
  const [open,setOpen]=useState(false),[rows,setRows]=useState<PlaylistSummary[]>([]),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[message,setMessage]=useState(""),[name,setName]=useState(playlist.name),[creating,setCreating]=useState(copy),[retry,setRetry]=useState(0);
  useEffect(()=>{
    if (!open || copy) return;
    const controller=new AbortController();
    void playlistRequest<{playlists:PlaylistSummary[]}>("/api/v1/playlists",{signal:controller.signal})
      .then(value=>setRows(value.playlists.filter(row=>source!=="mine" || row.id!==playlist.id)))
      .catch(failure=>{if (!controller.signal.aborted) setError(failure instanceof Error?failure.message:"Playlists could not be loaded.");})
      .finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[open,copy,playlist.id,source,retry]);
  async function transfer(targetId?:string) {
    if (busy) return; setBusy(true);setError("");
    try {
      const result=await playlistRequest<{playlist:PlaylistSummary;addedCount:number}>(`/api/v1/playlists/${playlist.id}/transfer`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({source,...(targetId?{targetId}:{name:name.trim()})})});
      setMessage(`${targetId?"Added":"Copied"} ${result.addedCount} ${result.addedCount===1?"title":"titles"} ${targetId?"to":"into"} ${result.playlist.name}.${targetId?" Existing titles were kept.":" Your copy is private and independent."}`);
      setOpen(false);onSaved?.(result.playlist);
    } catch (failure) {setError(failure instanceof Error?failure.message:"Titles could not be added.");}
    finally {setBusy(false);}
  }
  function submit(event:FormEvent) {event.preventDefault();void transfer();}
  return <div className={styles.transferControl}>
    <button type="button" className={copy?styles.primaryButton:styles.secondaryButton} disabled={!playlist.itemCount} onClick={()=>{setOpen(true);setLoading(!copy);setCreating(copy);setError("");setName(playlist.name);setMessage("");}}>{copy?"Save a copy":"Add all to playlist"}</button>
    {message?<p className={styles.message} role="status">{message}</p>:null}
    <PlaylistDialog open={open} title={copy?"Save a private copy":"Add all to playlist"} onDismiss={()=>setOpen(false)} dismissible={!busy}>
      <p className={styles.dialogSubtitle}>{playlist.itemCount} titles from {playlist.name}. {copy?"Future changes to the public playlist will not change your copy.":"Choose one of your playlists. Titles already there will be skipped."}</p>
      {!copy && !creating?<><div className={styles.pickerList} aria-busy={loading||busy}>
        {loading?<p className={styles.muted} role="status">Loading your playlists…</p>:rows.map(row=><button className={styles.destinationRow} type="button" disabled={busy} key={row.id} onClick={()=>void transfer(row.id)}><strong>{row.name}</strong><small>{row.itemCount} titles</small></button>)}
        {!loading&&!rows.length&&!error?<p className={styles.muted}>Create a new playlist to add these titles.</p>:null}
      </div><div className={styles.formActions}><button className={styles.secondaryButton} type="button" disabled={busy||loading} onClick={()=>setCreating(true)}>New playlist</button></div></>:null}
      {creating?<form className={styles.newPlaylistForm} onSubmit={submit}><label htmlFor={nameId}>Playlist name</label><input id={nameId} value={name} onChange={event=>setName(event.target.value)} maxLength={120} required disabled={busy}/><div className={styles.formActions}><button type="button" className={styles.secondaryButton} disabled={busy} onClick={()=>setOpen(false)}>Cancel</button><button className={styles.primaryButton} disabled={busy||!name.trim()}>{busy?"Saving…":copy?"Save copy":"Create and add all"}</button></div></form>:null}
      {error?<p className={styles.error} role="alert">{error} {!copy&&!creating?<button className={styles.textButton} type="button" onClick={()=>{setLoading(true);setError("");setRetry(value=>value+1);}}>Retry loading</button>:null}</p>:null}
    </PlaylistDialog>
  </div>;
}
