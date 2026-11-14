"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { PlaylistSummary, PlaylistItem, PublicPlaylistKind } from "@/modules/playlists/store";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { PlaylistDialog, playlistRequest } from "./dialog";
import styles from "./playlists.module.css";
import { MobileIcon } from "../mobile-icon";
import { PlaylistTransferButton } from "./transfer-button";
import { PlaylistButton } from "./playlist-button";
import { PublicPlaylistBanner } from "./public-playlist-banner";
import { AppLink } from "../app-link";

type CuratedKind = Exclude<PublicPlaylistKind, "community">;
const publicTabs = [{ kind: "movie", label: "Movies" }, { kind: "series", label: "TV Shows" }] as const;

type Edit = { kind: "create" } | { kind: "rename" | "delete"; playlist: PlaylistSummary };

export function PlaylistLibrary({ account, publicBrowse=false, initialSelectedId=null }: { account: UserAccount; publicBrowse?:boolean; initialSelectedId?:string|null }) {
  const endpoint=publicBrowse ? "/api/v1/playlists/public" : "/api/v1/playlists";
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]); const [selectedId, setSelectedId] = useState<string | null>(null);
  const [publicKind, setPublicKind] = useState<CuratedKind>("movie");
  const openedLink = useRef<string | null>(null);
  // Phones show a list → playlist drill-down. Opening a playlist adds a history
  // entry (?playlist=id) so swipe-back / Back returns to the list, not Home.
  const pushedPlaylist = useRef(false); const selectFromHistory = useRef<(id: string | null) => void>(() => {});
  const [items, setItems] = useState<PlaylistItem[]>([]); const [loading, setLoading] = useState(true); const [loadingItems, setLoadingItems] = useState(true);
  const [error, setError] = useState(""); const [itemError, setItemError] = useState(""); const [retry, setRetry] = useState(0);
  const [edit, setEdit] = useState<Edit | null>(null); const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [editError, setEditError] = useState("");
  const selected = playlists.find((playlist) => playlist.id === selectedId) ?? null;

  useEffect(() => {
    const controller = new AbortController();
    void playlistRequest<{ playlists: PlaylistSummary[] }>(endpoint, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      const linked = value.playlists.find(playlist => playlist.id === initialSelectedId);
      const openLink = initialSelectedId !== null && initialSelectedId !== openedLink.current;
      if (openLink && linked) {
        openedLink.current = linked.id;
        if (linked.publicKind === "series" || linked.publicKind === "movie") setPublicKind(linked.publicKind);
      }
      setPlaylists(value.playlists);
      const selectFirst = !openedLink.current && !window.matchMedia("(max-width:720px)").matches;
      setSelectedId((current) => {
        if (openLink) return linked?.id ?? null;
        if (value.playlists.some(playlist => playlist.id === current)) return current;
        return selectFirst ? value.playlists[0]?.id ?? null : null;
      });
      if (openLink && !linked) setError(publicBrowse ? "This public playlist is no longer available." : "This playlist is no longer available.");
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Playlists could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry,endpoint,initialSelectedId,publicBrowse]);

  useEffect(() => {
    if (!window.matchMedia("(max-width:720px)").matches) return;
    const url = new URL(window.location.href); const shown = url.searchParams.get("playlist");
    if (shown === selectedId) return;
    if (selectedId) url.searchParams.set("playlist", selectedId); else url.searchParams.delete("playlist");
    const next = url.pathname + url.search + url.hash;
    if (selectedId && !shown) { window.history.pushState(null, "", next); pushedPlaylist.current = true; }
    else window.history.replaceState(window.history.state, "", next);
  }, [selectedId]);
  useEffect(() => {
    function restore() {
      if (!window.matchMedia("(max-width:720px)").matches) return;
      const id = new URLSearchParams(window.location.search).get("playlist");
      pushedPlaylist.current = id !== null;
      selectFromHistory.current(id);
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  useEffect(() => { selectFromHistory.current = selectPlaylist; });

  useEffect(() => {
    if (!selectedId) return; const controller = new AbortController();
    void playlistRequest<{ playlist: PlaylistSummary; items: PlaylistItem[] }>(`${endpoint}/${selectedId}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setItems(value.items); }).catch((failure) => { if (!controller.signal.aborted) setItemError(failure instanceof Error ? failure.message : "The playlist could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoadingItems(false); });
    return () => controller.abort();
  }, [selectedId, retry,endpoint]);

  function openEditor(value: Edit) { setEditError(""); setName(value.kind === "create" ? "" : value.playlist.name); setEdit(value); }
  function selectPlaylist(id: string | null) { if (id !== selectedId) { setItems([]); setItemError(""); setLoadingItems(id !== null); setSelectedId(id); } }
  function selectPublicKind(kind: CuratedKind) {
    if (kind === publicKind) return;
    setPublicKind(kind);
    selectPlaylist(window.matchMedia("(max-width:720px)").matches ? null : playlists.find(playlist => playlist.publicKind === kind)?.id ?? null);
  }
  function showAllPlaylists() {
    if (pushedPlaylist.current) { pushedPlaylist.current = false; window.history.back(); } else selectPlaylist(null);
  }
  function retryLoad() { setLoading(true); setError(""); setItems([]); setItemError(""); setLoadingItems(selectedId !== null); setRetry((value) => value + 1); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!edit || busy) return; setBusy(true); setEditError("");
    try {
      if (edit.kind === "delete") {
        await playlistRequest(`/api/v1/playlists/${edit.playlist.id}`, { method: "DELETE" });
        const remaining = playlists.filter((playlist) => playlist.id !== edit.playlist.id); setPlaylists(remaining); selectPlaylist(remaining[0]?.id ?? null);
      } else {
        const { playlist } = await playlistRequest<{ playlist: PlaylistSummary }>(edit.kind === "create" ? "/api/v1/playlists" : `/api/v1/playlists/${edit.playlist.id}`, { method: edit.kind === "create" ? "POST" : "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name.trim() }) });
        setPlaylists((rows) => edit.kind === "create" ? [playlist, ...rows] : rows.map((row) => row.id === playlist.id ? playlist : row)); selectPlaylist(playlist.id);
      }
      setEdit(null);
    } catch (failure) { setEditError(failure instanceof Error ? failure.message : "The playlist could not be updated."); }
    finally { setBusy(false); }
  }
  async function remove(item: PlaylistItem) {
    if (!selectedId || busy) return; setBusy(true); setItemError(""); const playlistId = selectedId;
    try {
      await playlistRequest(`/api/v1/playlists/${playlistId}/items`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaType: item.mediaType, mediaId: item.mediaId }) });
      setItems((rows) => rows.filter((row) => row.mediaType !== item.mediaType || row.mediaId !== item.mediaId));
      setPlaylists((rows) => rows.map((row) => row.id === playlistId ? { ...row, itemCount: Math.max(0, row.itemCount - 1) } : row));
    } catch (failure) { setItemError(failure instanceof Error ? failure.message : "This title could not be removed."); }
    finally { setBusy(false); }
  }

  function savedCollection(playlist:PlaylistSummary) {
    if (publicBrowse) return;
    setPlaylists(rows=>[playlist,...rows.filter(row=>row.id!==playlist.id)]);
    selectPlaylist(playlist.id);setLoadingItems(true);setRetry(value=>value+1);
  }
  // Playlists can no longer be published; owners of an existing public playlist can still stop sharing it.
  async function stopSharing() {
    if (!selected || busy) return;setBusy(true);setItemError("");
    try {
      const {playlist}=await playlistRequest<{playlist:PlaylistSummary}>(`/api/v1/playlists/${selected.id}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({isPublic:false})});
      setPlaylists(rows=>rows.map(row=>row.id===playlist.id?playlist:row));
    } catch (failure) {setItemError(failure instanceof Error?failure.message:"Visibility could not be changed.");}
    finally {setBusy(false);}
  }

  function renderPlaylist(playlist: PlaylistSummary) {
    return <button key={playlist.id} className={publicBrowse ? styles.publicRow : undefined} type="button" aria-current={selectedId === playlist.id ? "page" : undefined} onClick={() => selectPlaylist(playlist.id)} disabled={busy}>{publicBrowse ? <PublicPlaylistBanner playlist={playlist} /> : null}<span className={styles.listIcon}><MobileIcon name="list" /></span><span className={styles.playlistCopy}><span>{playlist.name}</span><small>{playlist.itemCount} {playlist.itemCount === 1 ? "title" : "titles"}{publicBrowse?playlist.curated?" · Novi collection":" · Community":playlist.isPublic?" · Public":""}</small></span><span className={styles.listIcon}><MobileIcon name="chevron" /></span></button>;
  }

  return <main className={styles.page}>
    <CatalogHeader section="playlists" account={account} mobileTitle={publicBrowse?"Public Playlists":"Playlists"} mobileBack={publicBrowse ? { href: "/playlists", label: "Back to Playlists" } : undefined} />
    <div className={styles.pageHeading}><div><h1>{publicBrowse?"Public Playlists":"Playlists"}</h1><p>{publicBrowse?"Explore collections and save an independent copy to your profile.":"Keep movies and series together in your own collections."}</p></div>{!publicBrowse?<button className={styles.primaryButton} type="button" aria-label="New playlist" disabled={loading || busy} onClick={() => openEditor({ kind: "create" })}><MobileIcon name="plus" /><span>New playlist</span></button>:null}</div>
    <div className={styles.browseBar}>{publicBrowse?<AppLink className={`${styles.secondaryButton} ${styles.backLink}`} href="/playlists"><MobileIcon name="back" />Back to Playlists</AppLink>:<><AppLink className={styles.secondaryButton} href="/playlists/public">Browse Public Playlists</AppLink><AppLink className={styles.secondaryButton} href="/my-content">My Content</AppLink></>}{publicBrowse?<p>Copies do not sync with their source. Adding titles does not download media.</p>:null}</div>
    {publicBrowse && !loading && !error && playlists.length > 0 ? <div className={styles.publicTabs} role="tablist" aria-label="Public playlist type">
      {publicTabs.map(({ kind, label }) => <button key={kind} id={`public-tab-${kind}`} type="button" role="tab" aria-selected={publicKind === kind} aria-controls={`public-panel-${kind}`} tabIndex={publicKind === kind ? 0 : -1} onClick={() => selectPublicKind(kind)} onKeyDown={(event) => {
        const next = event.key === "Home" ? "movie" : event.key === "End" ? "series" :
          event.key === "ArrowLeft" || event.key === "ArrowRight" ? kind === "movie" ? "series" : "movie" : null;
        if (!next) return;
        event.preventDefault();
        selectPublicKind(next);
        document.getElementById(`public-tab-${next}`)?.focus();
      }}>{label}</button>)}
    </div> : null}
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={retryLoad}>Retry</button></div> : loading ? <ListSkeleton label="Loading playlists…" rows={4} /> : !playlists.length ? <div className={styles.empty}><h2>{publicBrowse?"No public playlists yet":"No playlists yet"}</h2><p>{publicBrowse?"Novi collections will appear here.":"Create a playlist here, browse public collections, or use Add to playlist on a title."}</p><a className={styles.secondaryButton} href="/browse">Browse titles</a></div> : <div className={`${styles.library} ${publicBrowse ? styles.publicLibrary : ""}`} data-selected={Boolean(selectedId)}>
      <nav className={styles.collectionList} aria-label={publicBrowse ? "Public playlists" : "Your playlists"}>
        {publicBrowse ? <>
          {publicTabs.map(({ kind }) => {
            const group = publicKind === kind ? playlists.filter(playlist => playlist.publicKind === kind) : [];
            return <div key={kind} id={`public-panel-${kind}`} role="tabpanel" aria-labelledby={`public-tab-${kind}`} hidden={publicKind !== kind}>
              <div className={styles.publicGroup}>{group.length ? group.map(renderPlaylist) : <p className={styles.muted}>No playlists yet.</p>}</div>
            </div>;
          })}
          <section className={styles.publicGroup} aria-labelledby="community-playlists">
            <h2 id="community-playlists">Community playlists</h2>
            {playlists.filter(playlist => playlist.publicKind === "community").map(renderPlaylist)}
          </section>
        </> : playlists.map(renderPlaylist)}
      </nav>
      {selectedId ? <section className={styles.collection} aria-busy={loadingItems} aria-labelledby="playlist-heading">
        <button className={styles.mobileBack} type="button" onClick={showAllPlaylists}><MobileIcon name="back" />All playlists</button>
        <div className={styles.collectionHeading}><div><h2 id="playlist-heading">{selected?.name}</h2><span>{selected?.itemCount ?? 0} {selected?.itemCount === 1 ? "title" : "titles"}</span></div><div className={styles.collectionActions}>{!publicBrowse?<><button className={styles.secondaryButton} type="button" disabled={!selected || busy} onClick={() => selected && openEditor({ kind: "rename", playlist: selected })}>Rename</button><button className={styles.textButton} type="button" disabled={!selected || busy} onClick={() => selected && openEditor({ kind: "delete", playlist: selected })}>Delete playlist</button></>:null}</div></div>
        {selected?<div className={styles.collectionTools}>{selected.description?<p>{selected.description}</p>:null}<div className={styles.bulkActions}>{publicBrowse?<PlaylistTransferButton key={`copy-${selected.id}`} playlist={selected} source="public" copy/>:null}<PlaylistTransferButton key={`merge-${selected.id}`} playlist={selected} source={publicBrowse?"public":"mine"} onSaved={savedCollection}/></div>{!publicBrowse && selected.isPublic?<div className={styles.visibility}><span><strong>Shared publicly</strong><small>Signed-in Novi users can browse this playlist. Playlists can no longer be made public, so once you stop sharing it stays private.</small></span><button className={styles.secondaryButton} type="button" disabled={busy} onClick={()=>void stopSharing()}>Stop sharing</button></div>:null}</div>:null}
        {itemError ? <p className={styles.error} role="alert">{itemError} <button className={styles.textButton} type="button" onClick={retryLoad}>Retry</button></p> : null}
        {loadingItems ? <ListSkeleton label="Loading titles…" rows={4} /> : !items.length && !itemError ? <div className={styles.empty}><p>This playlist is empty. Open a title and choose Add to playlist to save it here.</p><a className={styles.secondaryButton} href="/browse">Browse titles</a></div> : <div className={styles.titleGrid}>{items.map((item) => <article className={styles.titleCard} key={`${item.mediaType}:${item.mediaId}`}>
          <AppLink href={`/title/${item.mediaType}/${item.mediaId}`} preview={{ name: item.title, imageUrl: item.imageUrl, year: item.year ? String(item.year) : null, mediaType: item.mediaType }}><div className={styles.poster}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.title.slice(0, 1)}</span>}</div><h3>{item.title}</h3><p>{item.mediaType === "series" ? "TV series" : "Movie"}{item.year ? ` · ${item.year}` : ""}</p></AppLink>
          <div className={styles.itemActions}><PlaylistButton item={item} className={styles.textButton}/>{!publicBrowse?<button className={styles.textButton} type="button" disabled={busy} onClick={() => void remove(item)} aria-label={`Remove ${item.title} from ${selected?.name}`}>Remove</button>:null}</div>
        </article>)}</div>}
      </section> : null}
    </div>}
    <PlaylistDialog open={edit !== null} title={edit?.kind === "rename" ? "Rename playlist" : edit?.kind === "delete" ? "Delete playlist" : "New playlist"} onDismiss={() => setEdit(null)} dismissible={!busy}>
      <form onSubmit={(event) => void save(event)}>
        {edit?.kind === "delete" ? <p className={styles.dialogSubtitle}>Delete “{edit.playlist.name}”? This removes the collection and its saved references. Your media files and watchlist are kept.</p> : <div className={styles.newPlaylistForm}><label htmlFor="playlist-name">Playlist name</label><input id="playlist-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required disabled={busy} /></div>}
        {editError ? <p className={styles.error} role="alert">{editError}</p> : null}
        <div className={styles.formActions}><button className={styles.secondaryButton} type="button" onClick={() => setEdit(null)} disabled={busy}>Cancel</button><button className={edit?.kind === "delete" ? styles.dangerButton : styles.primaryButton} disabled={busy || (edit?.kind !== "delete" && !name.trim())}>{busy ? "Saving…" : edit?.kind === "delete" ? "Delete playlist" : edit?.kind === "rename" ? "Save name" : "Create playlist"}</button></div>
      </form>
    </PlaylistDialog>
  </main>;
}
