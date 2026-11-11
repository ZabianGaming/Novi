import { ACCOUNT_CHANGED_EVENT } from "@/modules/accounts/client";
import { playbackSearchParams } from "@/modules/playback/href";
import { bulkProgressPayload } from "@/modules/playback/bulk";
import { completedPlayback, resumablePlayback, trackablePlayback } from "@/modules/playback/progress-policy";
import { loadOfflineModules } from "./offline-modules";
import { recordManualViewing } from "./viewing-history-client";
import {applyResumeFences,resumeAllowed,resumeGeneration} from "../public/resume-core.js";

export const HISTORY_KEY = "novi:watch-history:v2";
export const HISTORY_CHANGED_EVENT = "novi:playback-history-changed";

export interface PlaybackContext {
  resumeGeneration?: number;
  isAnime?: boolean;
  absoluteEpisode?: number | null;
  tvdbId: number;
  mediaType: "series" | "movie";
  name: string;
  year: string | null;
  imdbId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  episodeTvdbId?: number | null;
  episodeName?: string | null;
  imageUrl?: string | null;
}

export interface PlaybackHistoryItem extends PlaybackContext {
  accountId: string;
  key: string;
  playbackHref: string | null;
  positionSeconds: number;
  durationSeconds: number;
  completed: boolean;
  explicitCheckpoint?: boolean;
  watchedAt: string;
}

const subscribers = new Set<() => void>();
const historyWrittenAt = new Map<string, number>();
let browserEventsAttached = false;

export function subscribePlaybackHistory(listener: () => void) {
  subscribers.add(listener);
  if (!browserEventsAttached && typeof window !== "undefined") {
    window.addEventListener(HISTORY_CHANGED_EVENT, notifySubscribers);
    window.addEventListener("storage", notifySubscribers);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, notifySubscribers);
    browserEventsAttached = true;
  }
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size && browserEventsAttached) {
      window.removeEventListener(HISTORY_CHANGED_EVENT, notifySubscribers);
      window.removeEventListener("storage", notifySubscribers);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, notifySubscribers);
      browserEventsAttached = false;
    }
  };
}

export function playbackKey(item: Pick<PlaybackContext, "mediaType" | "tvdbId" | "seasonNumber" | "episodeNumber">) {
  return item.mediaType === "series" && Number.isInteger(item.seasonNumber) && Number.isInteger(item.episodeNumber)
    ? `series:${item.tvdbId}:s${item.seasonNumber}:e${item.episodeNumber}`
    : `${item.mediaType}:${item.tvdbId}`;
}

export function readPlaybackHistory(): PlaybackHistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const owner = currentOwner();
    if (!owner) return [];
    const stored = JSON.parse(localStorage.getItem(`${HISTORY_KEY}:${owner}`) ?? "[]") as unknown;
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((value): PlaybackHistoryItem[] => {
      if (!isHistoryItem(value)||!resumeAllowed(owner,value)) return [];
      return [{
        ...value,
        accountId: owner,
        key: typeof value.key === "string" ? value.key : playbackKey(value),
        playbackHref: typeof value.playbackHref === "string" ? value.playbackHref : null,
        positionSeconds: finite(value.positionSeconds),
        durationSeconds: finite(value.durationSeconds),
        completed: value.completed === true,
      }];
    });
  } catch { return []; }
}

export function playbackHref(href: string, context: PlaybackContext, options: { resume?: boolean } = {}) {
  const [pathname, query = ""] = href.split("?");
  const parameters = new URLSearchParams(query);
  for (const [key, value] of playbackSearchParams(context, options)) parameters.set(key, value);
  return `${pathname}?${parameters}`;
}

export function savePlaybackProgress(context: PlaybackContext, playbackHrefValue: string, positionSeconds: number, durationSeconds: number, ended = false, inferNearEndCompletion = true) {
  const duration = finite(durationSeconds);
  const position = Math.min(finite(positionSeconds), duration || Number.MAX_SAFE_INTEGER);
  const completed = completedPlayback(position, duration, ended, inferNearEndCompletion);
  if (!trackablePlayback({ positionSeconds: position, completed })) return;
  writeItem({ ...context, key: playbackKey(context), playbackHref: playbackHrefValue, positionSeconds: completed ? duration : position, durationSeconds: duration, completed, watchedAt: new Date().toISOString() });
}

export function setPlaybackWatched(context: PlaybackContext, completed: boolean, expectedAccount?: string) {
  const history = readPlaybackHistory();
  const key = playbackKey(context);
  const current = history.find((item) => item.key === key);
  if (!completed) return removeItems([key], expectedAccount);
  recordWatchedActions([context], expectedAccount);
  return writeItem({ ...context,resumeGeneration:currentResumeGeneration(key), key, playbackHref: current?.playbackHref ?? null, positionSeconds: current?.durationSeconds ?? 0, durationSeconds: current?.durationSeconds ?? 0, completed: true, watchedAt: new Date().toISOString() }, expectedAccount);
}

/**
 * Mark a whole season or series watched or unwatched in one pass. One request
 * instead of one per episode, so a sixty-episode series does not become sixty
 * round trips.
 */
export function setPlaybackWatchedMany(contexts: PlaybackContext[], completed: boolean, expectedAccount?: string) {
  if (!contexts.length) return Promise.resolve(true);
  if (completed) recordWatchedActions(contexts, expectedAccount);
  const history = readPlaybackHistory();
  const payload = bulkProgressPayload(contexts, completed, history, new Date().toISOString());
  return saveMany(payload.items.map(item=>({...item,resumeGeneration:currentResumeGeneration(item.key)})) as Omit<PlaybackHistoryItem, "accountId">[], payload.removedKeys, expectedAccount);

}

export function resumable(item: PlaybackHistoryItem | undefined) {
  return resumablePlayback(item);
}

function currentOwner(): string | null {
  try { return JSON.parse(localStorage.getItem("novi:offline:profile:v2") || "null")?.id || null; } catch { return null; }
}
type OfflineCore = {
  queueProgress: (owner: string, item: unknown) => void;
  pendingSnapshot: (owner: string) => { items: Record<string, PlaybackHistoryItem>; storageKeys: string[] };
  acknowledgeProgress: (snapshot: { storageKeys: string[] }) => void;
};
async function offlineCore() {
  return (await loadOfflineModules()).core as OfflineCore;
}
async function resolveOwner() {
  // Pin writes to the cached authenticated identity; the API rejects a changed login.
  const cached = currentOwner(); if (cached) return cached;
  const response = await fetch("/api/v1/auth/session", { cache: "no-store" });
  if (!response.ok) return null;
  const { user } = await response.json() as { user?: { id: string; displayName: string } };
  if (!user?.id) return null;
  localStorage.setItem("novi:offline:profile:v2", JSON.stringify({ id: user.id, name: user.displayName }));
  return user.id as string;
}
function writeItem(item: Omit<PlaybackHistoryItem, "accountId"> | PlaybackHistoryItem, expectedAccount?: string) {
  return saveMany([item], [], expectedAccount);
}
function recordWatchedActions(contexts: PlaybackContext[], expectedAccount?: string) {
  const at = new Date().toISOString();
  void resolveOwner().then(owner => { if (owner && (!expectedAccount || owner === expectedAccount)) for (const context of contexts) recordManualViewing(context, owner, at); }).catch(() => undefined);
}
async function removeItems(keys: string[], expectedAccount?: string) { return saveMany([], keys, expectedAccount); }
async function saveMany(items: Omit<PlaybackHistoryItem, "accountId">[], removedKeys: string[], expectedAccount?: string) {
  try {
    const owner = await resolveOwner(); if (!owner || expectedAccount && expectedAccount !== owner) return false;
    items=items.filter(item=>resumeAllowed(owner,item));
    // An unsupported offline module must not block authenticated online progress.
    const core = await offlineCore().catch(() => null);
    for (const item of items) core?.queueProgress(owner, item);
    const touched = new Set([...items.map((item) => item.key), ...removedKeys]);
    const history = currentOwner() === owner ? readPlaybackHistory() : [];
    writeHistory([...items.map((item) => ({ ...item, accountId: owner })), ...history.filter((item) => !touched.has(item.key))].slice(0, 500), owner);
    // Snapshot only these records. Concurrent newer writes must survive acknowledgement.
    const snapshot = core?.pendingSnapshot(owner) ?? { items: {}, storageKeys: [] };
    const storageKeys = snapshot.storageKeys.filter((storageKey) => {
      try {
        const record = JSON.parse(localStorage.getItem(storageKey) || "null");
        return removedKeys.includes(record?.key) || items.some((item) => item.key === record?.key && item.watchedAt === record?.watchedAt);
      } catch { return false; }
    });
    const response = await fetch("/api/v1/playback/progress/bulk", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ items, removedKeys, expectedUserId: owner }), keepalive: true });
    if (response.ok) {core?.acknowledgeProgress({ storageKeys });const saved=await response.json() as {resumeStates?:unknown};applyResumeFences(owner,saved.resumeStates);}
    // When available, the offline core queues failed viewing progress. Unwatch requires a connection.
    return response.ok;
  } catch { return false; /* Saving must not interrupt playback; the outbox retries when online. */ }
}
export async function syncPlaybackHistory(snapshot?: { userId: string; items: unknown[]; resumeStates?: unknown; readStartedAt?: number }) {
  if (typeof window === "undefined") return [];
  try {
    const owner = await resolveOwner(); if (!owner) return [];
    let payload = snapshot;
    if (!payload) {
      const response = await fetch(`/api/v1/playback/progress?expectedUserId=${encodeURIComponent(owner)}`, { cache: "no-store" });
      if (!response.ok) return readPlaybackHistory();
      payload = await response.json() as { userId: string; items: unknown[]; resumeStates?: unknown };
    }
    if (payload.userId !== owner || currentOwner() !== owner) return readPlaybackHistory();
    applyResumeFences(owner,payload.resumeStates);
    // An offline-sync snapshot predates its uploads. Never overwrite history
    // changed by active playback or another refresh while that sync was running.
    const readStartedAt = snapshot?.readStartedAt;
    if (readStartedAt !== undefined && ((historyWrittenAt.get(owner) ?? -Infinity) >= readStartedAt || readPlaybackHistory().some(item => Date.parse(item.watchedAt) >= readStartedAt))) return readPlaybackHistory();
    // An unsupported offline module must not block authenticated online progress.
    const core = await offlineCore().catch(() => null);
    const remote = Array.isArray(payload.items) ? payload.items.filter(isHistoryItem).filter(item=>resumeAllowed(owner,item)) : [];
    const pending = Object.values(core?.pendingSnapshot(owner).items ?? {}).filter(isHistoryItem);
    const merged = [...pending, ...remote].sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt)).filter((item, index, all) => all.findIndex((candidate) => candidate.key === item.key) === index).map((item) => ({ ...item, accountId: owner })).slice(0, 500);
    writeHistory(merged, owner); return merged;
  } catch { return readPlaybackHistory(); }
}
function writeHistory(history: PlaybackHistoryItem[], owner: string) {
  localStorage.setItem(`${HISTORY_KEY}:${owner}`, JSON.stringify(history));
  historyWrittenAt.set(owner, Date.now());
  window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT));
}

function notifySubscribers() { for (const subscriber of subscribers) subscriber(); }
export function currentResumeGeneration(key:string){const owner=currentOwner();return owner?resumeGeneration(owner,key):0;}
function finite(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0; }
function isHistoryItem(value: unknown): value is PlaybackHistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PlaybackHistoryItem>;
  return Number.isSafeInteger(item.tvdbId) && (item.mediaType === "series" || item.mediaType === "movie") && typeof item.name === "string" && typeof item.watchedAt === "string" && trackablePlayback(item);
}
