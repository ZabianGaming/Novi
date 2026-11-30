"use client";
import { useEffect, useRef, useState } from "react";
import { ACCOUNT_CHANGED_EVENT } from "@/modules/accounts/client";
import { normalizeContinueDismissals } from "@/modules/playback/continue-dismissals";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { ActionTitle } from "../acquisition-client";
import { cardActionState } from "../card-progress-actions";
import { CONTINUE_CHANGED_EVENT } from "../card-quick-actions";
import type { PlaybackHistoryItem } from "../playback-history";

/**
 * Whether this title currently shows in the signed-in account's Continue
 * Watching row, and an action that dismisses it there (issue #36). Watching it
 * again brings it back, exactly like the card menu's removal.
 */
export function useContinueRemoval(title: ActionTitle, history: PlaybackHistoryItem[], loaded: boolean) {
  const [account, setAccount] = useState<{ userId: string; listed: boolean } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [revision, setRevision] = useState(0);
  const working = useRef(false);
  const titleRows = history.filter(row => row.mediaType === title.mediaType && row.tvdbId === title.tvdbId);
  // Recheck only when this title's own progress changes, not on every history sync.
  const rowsKey = titleRows.map(row => `${row.key}@${row.watchedAt}:${row.completed ? 1 : 0}:${row.positionSeconds}`).join("|");
  const hasProgress = titleRows.length > 0;

  useEffect(() => {
    const changed = () => setRevision(value => value + 1);
    window.addEventListener(CONTINUE_CHANGED_EVENT, changed); window.addEventListener(ACCOUNT_CHANGED_EVENT, changed);
    return () => { window.removeEventListener(CONTINUE_CHANGED_EVENT, changed); window.removeEventListener(ACCOUNT_CHANGED_EVENT, changed); };
  }, []);
  useEffect(() => {
    if (!loaded || !hasProgress) return;
    const controller = new AbortController();
    const item: CatalogItem = { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, slug: null, imageUrl: title.imageUrl ?? null, year: title.year, releaseDate: title.releaseDate ?? null, overview: title.overview ?? null, score: 0 };
    void (async () => {
      const response = await fetch("/api/v1/continue-watching", { cache: "no-store", signal: controller.signal });
      if (!response.ok) return setAccount(null);
      const value = await response.json() as { userId: string; dismissals: unknown };
      const state = await cardActionState(item, history.filter(row => row.accountId === value.userId), normalizeContinueDismissals(value.dismissals));
      if (!controller.signal.aborted) setAccount({ userId: value.userId, listed: state.inContinueWatching });
    })().catch(() => { if (!controller.signal.aborted) setAccount(null); });
    return () => controller.abort();
    // `history` is read through rowsKey so unrelated titles do not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, hasProgress, rowsKey, revision, title.mediaType, title.tvdbId]);

  async function remove(): Promise<string> {
    if (!account || working.current) return "";
    working.current = true; setRemoving(true);
    try {
      const response = await fetch("/api/v1/continue-watching", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedUserId: account.userId, mediaType: title.mediaType, tvdbId: title.tvdbId }) });
      const value = await response.json() as { userId?: string; dismissals?: unknown; detail?: string };
      if (!response.ok) throw new Error(value.detail || "Could not update Continue Watching.");
      setAccount({ userId: account.userId, listed: false });
      window.dispatchEvent(new CustomEvent(CONTINUE_CHANGED_EVENT, { detail: value }));
      return "Removed from Continue Watching.";
    } catch (error) { return error instanceof Error ? error.message : "Could not update Continue Watching."; }
    finally { working.current = false; setRemoving(false); }
  }
  return { listed: loaded && hasProgress && Boolean(account?.listed), removing, remove };
}
