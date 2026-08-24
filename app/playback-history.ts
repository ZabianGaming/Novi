import { ACCOUNT_CHANGED_EVENT, accountStorageKey, getActiveAccount } from "@/modules/accounts/client";
import { playbackSearchParams } from "@/modules/playback/href";
import { bulkProgressPayload } from "@/modules/playback/bulk";

export const HISTORY_KEY = "novi:watch-history:v1";
export const HISTORY_CHANGED_EVENT = "novi:playback-history-changed";

export interface PlaybackContext {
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
  watchedAt: string;
}

const subscribers = new Set<() => void>();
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
    const account = getActiveAccount();
    const scopedKey = accountStorageKey("watch-history:v1", account.id);
    const scoped = localStorage.getItem(scopedKey);
    const legacy = scoped === null ? localStorage.getItem(HISTORY_KEY) : null;
    if (legacy !== null) localStorage.setItem(scopedKey, legacy);
    const stored = JSON.parse(scoped ?? legacy ?? "[]") as unknown;
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((value): PlaybackHistoryItem[] => {
      if (!isHistoryItem(value)) return [];
      return [{
        ...value,
        accountId: account.id,
        key: typeof value.key === "string" ? value.key : playbackKey(value),
        playbackHref: typeof value.playbackHref === "string" ? value.playbackHref : null,
        positionSeconds: finite(value.positionSeconds),
        durationSeconds: finite(value.durationSeconds),
        completed: value.completed === true,
      }];
    });
  } catch { localStorage.removeItem(accountStorageKey("watch-history:v1")); return []; }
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
  const completed = ended || (inferNearEndCompletion && duration > 0 && (position / duration >= 0.9 || duration - position <= 120));
  writeItem({ ...context, key: playbackKey(context), playbackHref: playbackHrefValue, positionSeconds: completed ? duration : position, durationSeconds: duration, completed, watchedAt: new Date().toISOString() });
}

export function setPlaybackWatched(context: PlaybackContext, completed: boolean) {
  const history = readPlaybackHistory();
  const key = playbackKey(context);
  const current = history.find((item) => item.key === key);
  if (!completed) { writeHistory(history.filter((item) => item.key !== key)); void fetch(`/api/v1/playback/progress?key=${encodeURIComponent(key)}`, { method: "DELETE", keepalive: true }).catch(() => undefined); return; }
  writeItem({ ...context, key, playbackHref: current?.playbackHref ?? null, positionSeconds: current?.durationSeconds ?? 0, durationSeconds: current?.durationSeconds ?? 0, completed: true, watchedAt: new Date().toISOString() });
}

/**
 * Mark a whole season or series watched or unwatched in one pass. One request
 * instead of one per episode, so a sixty-episode series does not become sixty
 * round trips.
 */
export function setPlaybackWatchedMany(contexts: PlaybackContext[], completed: boolean) {
  if (!contexts.length) return;
  const history = readPlaybackHistory();
  const payload = bulkProgressPayload(contexts, completed, history, new Date().toISOString());
  const touched = new Set([...payload.items.map((item) => item.key), ...payload.removedKeys]);
  const accountId = getActiveAccount().id;
  const saved = payload.items.map((item) => ({ ...item, accountId })) as PlaybackHistoryItem[];
  writeHistory([...saved, ...history.filter((item) => !touched.has(item.key))].slice(0, 500));
  void fetch("/api/v1/playback/progress/bulk", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => undefined);
}

export function resumable(item: PlaybackHistoryItem | undefined) {
  return Boolean(item && !item.completed && item.playbackHref && item.positionSeconds >= 10 && (!item.durationSeconds || item.durationSeconds - item.positionSeconds > 30));
}

function writeItem(item: Omit<PlaybackHistoryItem, "accountId"> | PlaybackHistoryItem) {
  const history = readPlaybackHistory().filter((candidate) => candidate.key !== item.key);
  const saved = { ...item, accountId: getActiveAccount().id };
  writeHistory([saved, ...history].slice(0, 500));
  void fetch("/api/v1/playback/progress", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(saved), keepalive: true }).catch(() => undefined);
}

export async function syncPlaybackHistory() {
  if (typeof window === "undefined") return readPlaybackHistory();
  try {
    const response = await fetch("/api/v1/playback/progress", { cache: "no-store" });
    if (!response.ok) return readPlaybackHistory();
    const payload = await response.json() as { items?: PlaybackHistoryItem[] };
    const local = readPlaybackHistory(); const remote = Array.isArray(payload.items) ? payload.items.filter(isHistoryItem) : [];
    const merged = [...local, ...remote].sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt)).filter((item, index, all) => all.findIndex((candidate) => candidate.key === item.key) === index).slice(0, 500);
    writeHistory(merged); return merged;
  } catch { return readPlaybackHistory(); }
}

function writeHistory(history: PlaybackHistoryItem[]) {
  localStorage.setItem(accountStorageKey("watch-history:v1"), JSON.stringify(history));
  window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT));
}

function notifySubscribers() { for (const subscriber of subscribers) subscriber(); }
function finite(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0; }
function isHistoryItem(value: unknown): value is PlaybackHistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PlaybackHistoryItem>;
  return Number.isSafeInteger(item.tvdbId) && (item.mediaType === "series" || item.mediaType === "movie") && typeof item.name === "string" && typeof item.watchedAt === "string";
}
