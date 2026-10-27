"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { CatalogItem } from "@/modules/tvdb/client";
import { ACCOUNT_CHANGED_EVENT } from "@/modules/accounts/client";
import type { RequestTarget } from "./acquisition-client";
import { WatchlistButton } from "./watchlist-button";
import { PlaylistButton } from "./playlists/playlist-button";
import { cardActionState, markCardWatched, type CardActionState } from "./card-progress-actions";
import { readPlaybackHistory, syncPlaybackHistory } from "./playback-history";
import { normalizeContinueDismissals, type ContinueDismissals } from "@/modules/playback/continue-dismissals";
import styles from "./card-quick-actions.module.css";

export const CONTINUE_CHANGED_EVENT = "novi:continue-watching-changed";

export function CardQuickActions({ item, inline = false, target }: { item: CatalogItem; inline?: boolean; target?: RequestTarget }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const playlistActive = useRef(false), working = useRef(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [userId, setUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [actions, setActions] = useState<CardActionState | null>(null);
  const [dismissals, setDismissals] = useState<ContinueDismissals>({});
  const playlistChanged = useCallback((value: boolean) => { playlistActive.current = value; }, []);
  const title = { mediaType: item.mediaType, mediaId: String(item.tvdbId), title: item.name, imageUrl: item.imageUrl, year: item.year, overview: item.overview };
  const episode = target?.kind === "episode";

  function close(focus = false) {
    if (playlistActive.current || working.current) return;
    setOpen(false);
    if (focus) trigger.current?.focus();
  }
  function show() {
    setMessage("");
    if (!open) { setUserId(null); setActions(null); }
    const rect = trigger.current?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.right - 250, window.innerWidth - 258)) });
    if (open) menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    setOpen(true);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const rect = menu.current?.getBoundingClientRect();
    // Measure the portaled menu before paint so keyboard focus and placement
    // do not depend on a later animation frame (including background windows).
    if (rect) setPosition(previous => ({ ...previous, top: Math.max(8, Math.min(previous.top, window.innerHeight - rect.height - 8)) }));
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void Promise.all([fetch("/api/v1/continue-watching", { cache: "no-store", signal: controller.signal }), syncPlaybackHistory()]).then(async ([response, history]) => {
      if (!response.ok) throw new Error("Your account actions could not be loaded. Try again.");
      const value = await response.json() as { userId: string; dismissals: unknown };
      const saved = normalizeContinueDismissals(value.dismissals);
      const state = await cardActionState(item, history.filter(row => row.accountId === value.userId), saved, target);
      if (!controller.signal.aborted) { setUserId(value.userId); setDismissals(saved); setActions(state); }
    }).catch(error => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Account actions are unavailable."); });
    const outside = (event: globalThis.PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape" && !playlistActive.current) { event.preventDefault(); close(true); } };
    const accountChanged = () => { setOpen(false); };
    window.addEventListener("pointerdown", outside); window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", accountChanged); window.addEventListener(ACCOUNT_CHANGED_EVENT, accountChanged);
    window.addEventListener("keydown", escape);
    return () => {
      controller.abort(); window.removeEventListener("pointerdown", outside); window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", accountChanged); window.removeEventListener(ACCOUNT_CHANGED_EVENT, accountChanged);
      window.removeEventListener("keydown", escape);
    };
    // Handlers read current busy/dialog refs; opening is the lifecycle boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (playlistActive.current) return;
    if (event.key === "Tab") { close(); trigger.current?.focus(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)') ?? [])];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus();
  }
  async function update(action: "watched" | "unwatched" | "remove") {
    if (!userId || working.current) return;
    working.current = true; setBusy(true); setMessage("");
    try {
      if (action === "remove") {
        const response = await fetch("/api/v1/continue-watching", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedUserId: userId, mediaType: item.mediaType, tvdbId: item.tvdbId }) });
        const value = await response.json() as { userId?: string; dismissals?: unknown; detail?: string };
        if (!response.ok) throw new Error(value.detail || "Could not update Continue Watching.");
        window.dispatchEvent(new CustomEvent(CONTINUE_CHANGED_EVENT, { detail: value }));
        setDismissals(normalizeContinueDismissals(value.dismissals));
        setActions(current => current ? { ...current, inContinueWatching: false } : current);
        setMessage("Removed from Continue Watching.");
      } else {
        await markCardWatched(item, action === "watched", userId, target);
        setActions(await cardActionState(item, readPlaybackHistory().filter(row => row.accountId === userId), dismissals, target));
        setMessage(action === "watched" ? "Marked as watched." : "Marked as unwatched.");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this change. Try again."); }
    finally { working.current = false; setBusy(false); }
  }

  return <div className={`${styles.actions} ${inline ? styles.inline : ""}`}>
    <button ref={trigger} className={styles.button} type="button" aria-label={`More actions for ${item.name}`} title="More actions" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { if (open) close(); else show(); }}
      onKeyDown={event => { if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); show(); } }}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
    </button>
    {open ? createPortal(<div ref={menu} id={id} role="menu" tabIndex={-1} aria-label={`Actions for ${item.name}`} aria-busy={busy} className={styles.menu} style={{ ...position, maxHeight: `calc(100dvh - ${position.top + 8}px)` }}
      onKeyDown={keys} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && !trigger.current?.contains(event.relatedTarget as Node)) close(); }}>
      <div className={styles.menuTitle}>{item.name}</div>
      <WatchlistButton menuItem className={styles.menuItem} item={{ ...title, metadata: { releaseDate: item.releaseDate, overview: item.overview } }} />
      <PlaylistButton menuItem className={styles.menuItem} item={title} onDialogOpenChange={playlistChanged} />
      {actions && (actions.canMarkWatched || actions.canMarkUnwatched) ? <div role="separator" className={styles.divider} /> : null}
      {actions?.canMarkWatched ? <button role="menuitem" type="button" className={styles.menuItem} disabled={!userId || busy} onClick={() => void update("watched")}><span aria-hidden="true">✓</span>Mark {episode ? "episode " : item.mediaType === "series" ? "series " : ""}as watched</button> : null}
      {actions?.canMarkUnwatched ? <button role="menuitem" type="button" className={styles.menuItem} disabled={!userId || busy} onClick={() => void update("unwatched")}><span aria-hidden="true">↺</span>Mark {episode ? "episode " : item.mediaType === "series" ? "series " : ""}as unwatched</button> : null}
      {actions?.inContinueWatching ? <><div role="separator" className={styles.divider} /><button role="menuitem" type="button" className={styles.menuItem} disabled={!userId || busy} onClick={() => void update("remove")}><span aria-hidden="true">−</span>Remove from Continue Watching</button></> : null}
      {message ? <p className={styles.message} role="status">{message}</p> : null}
    </div>, document.body) : null}
  </div>;
}
