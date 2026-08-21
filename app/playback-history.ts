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
}

export interface PlaybackHistoryItem extends PlaybackContext {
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
    browserEventsAttached = true;
  }
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size && browserEventsAttached) {
      window.removeEventListener(HISTORY_CHANGED_EVENT, notifySubscribers);
      window.removeEventListener("storage", notifySubscribers);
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
    const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]") as unknown;
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((value): PlaybackHistoryItem[] => {
      if (!isHistoryItem(value)) return [];
      return [{
        ...value,
        key: typeof value.key === "string" ? value.key : playbackKey(value),
        playbackHref: typeof value.playbackHref === "string" ? value.playbackHref : null,
        positionSeconds: finite(value.positionSeconds),
        durationSeconds: finite(value.durationSeconds),
        completed: value.completed === true,
      }];
    });
  } catch { return []; }
}

export function playbackHref(href: string, context: PlaybackContext) {
  const [pathname] = href.split("?");
  const parameters = new URLSearchParams({ tvdbId: String(context.tvdbId), mediaType: context.mediaType, name: context.name });
  if (context.year) parameters.set("year", context.year);
  if (context.imdbId) parameters.set("imdbId", context.imdbId);
  if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
  if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
  if (Number.isInteger(context.episodeTvdbId)) parameters.set("episodeTvdbId", String(context.episodeTvdbId));
  if (context.episodeName) parameters.set("episodeName", context.episodeName);
  return `${pathname}?${parameters}`;
}

export function savePlaybackProgress(context: PlaybackContext, playbackHrefValue: string, positionSeconds: number, durationSeconds: number, ended = false) {
  const duration = finite(durationSeconds);
  const position = Math.min(finite(positionSeconds), duration || Number.MAX_SAFE_INTEGER);
  const completed = ended || (duration > 0 && (position / duration >= 0.9 || duration - position <= 120));
  writeItem({ ...context, key: playbackKey(context), playbackHref: playbackHrefValue, positionSeconds: completed ? duration : position, durationSeconds: duration, completed, watchedAt: new Date().toISOString() });
}

export function setPlaybackWatched(context: PlaybackContext, completed: boolean) {
  const history = readPlaybackHistory();
  const key = playbackKey(context);
  const current = history.find((item) => item.key === key);
  if (!completed) return writeHistory(history.filter((item) => item.key !== key));
  writeItem({ ...context, key, playbackHref: current?.playbackHref ?? null, positionSeconds: current?.durationSeconds ?? 0, durationSeconds: current?.durationSeconds ?? 0, completed: true, watchedAt: new Date().toISOString() });
}

export function resumable(item: PlaybackHistoryItem | undefined) {
  return Boolean(item && !item.completed && item.playbackHref && item.positionSeconds >= 10 && (!item.durationSeconds || item.durationSeconds - item.positionSeconds > 30));
}

function writeItem(item: PlaybackHistoryItem) {
  const history = readPlaybackHistory().filter((candidate) => candidate.key !== item.key);
  writeHistory([item, ...history].slice(0, 500));
}

function writeHistory(history: PlaybackHistoryItem[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT));
}

function notifySubscribers() { for (const subscriber of subscribers) subscriber(); }
function finite(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0; }
function isHistoryItem(value: unknown): value is PlaybackHistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PlaybackHistoryItem>;
  return Number.isSafeInteger(item.tvdbId) && (item.mediaType === "series" || item.mediaType === "movie") && typeof item.name === "string" && typeof item.watchedAt === "string";
}
