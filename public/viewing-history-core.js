// Shared by the web and static offline players. History has no resume position
// or elapsed-time estimate. Measured contributions use their own durable outbox.
import { attachWatchMeasurement, flushWatchTime, queueWatchTime } from "./watch-time-core.js";
const PREFIX = "novi:viewing-outbox:v1:";
const ACTIVE = "novi:viewing-active:v1:";
export const VIEWING_HISTORY_CHANGED = "novi:viewing-history-changed";
const running = new Map();
let timer;
export function viewingOwner() { try { return JSON.parse(localStorage.getItem("novi:offline:profile:v2") || "null")?.id || null; } catch { return null; } }
export function viewingMedia(context) {
  const type = context.mediaType, id = type === "book" ? context.bookId : String(context.tvdbId);
  const key = type === "book" ? `book:${id}` : type === "series" ? `series:${id}:s${context.seasonNumber}:e${context.episodeNumber}` : `movie:${id}`;
  const metadata = { name: String(context.name || context.title || "").trim().slice(0,240) };
  for (const field of ["year","seasonNumber","episodeNumber","episodeName","author"]) if (context[field] != null) metadata[field] = field === "year" ? String(context[field]).slice(0,10) : typeof context[field] === "string" ? context[field].slice(0,240) : context[field];
  if (!metadata.name || !["movie","series","book"].includes(type)
    || (type === "book" ? !/^OL\d+W$/.test(id) || id.length>40 : !/^[1-9]\d{0,14}$/.test(id))
    || type === "series" && (![metadata.seasonNumber,metadata.episodeNumber].every(value=>Number.isSafeInteger(value)&&value>=0))) return null;
  return { mediaKey: key, mediaType: type, mediaId: id, metadata };
}
export function pendingViewings(owner) {
  const entries = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index); if (!key?.startsWith(`${PREFIX}${owner}:`)) continue;
    try {
      const value = localStorage.getItem(key), item = JSON.parse(value);
      const media = item?.metadata && viewingMedia({ ...item.metadata, mediaType:item.mediaType, tvdbId:Number(item.mediaId),bookId:item.mediaId });
      if (media?.mediaKey===item.mediaKey && media.mediaId===item.mediaId && /^[0-9a-f-]{36}$/i.test(item.viewingId)
        && ["playback","manual"].includes(item.origin) && typeof item.completed==="boolean" && Number.isFinite(Date.parse(item.firstObservedAt))
        && Number.isFinite(Date.parse(item.lastObservedAt)) && Date.parse(item.firstObservedAt)<=Date.parse(item.lastObservedAt)) entries.push({ key, value, item });
    } catch { /* Keep damaged entries separate. */ }
  }
  return entries;
}
export function queueViewing(owner, item) {
  try {
    const key = `${PREFIX}${owner}:${item.viewingId}`, previous = JSON.parse(localStorage.getItem(key) || "null");
    if (previous && previous.mediaKey !== item.mediaKey) return;
    const merged = previous ? { ...item, firstObservedAt: Date.parse(previous.firstObservedAt) < Date.parse(item.firstObservedAt) ? previous.firstObservedAt : item.firstObservedAt,
      lastObservedAt: Date.parse(previous.lastObservedAt) > Date.parse(item.lastObservedAt) ? previous.lastObservedAt : item.lastObservedAt, completed: previous.completed || item.completed } : item;
    localStorage.setItem(key, JSON.stringify(merged));
    const activeKey = `${ACTIVE}${owner}:${item.mediaKey}`;
    const active = JSON.parse(localStorage.getItem(activeKey) || "null");
    if (merged.completed) { if (active?.viewingId === merged.viewingId) localStorage.removeItem(activeKey); }
    else if (!active || active.viewingId === merged.viewingId || Date.parse(merged.lastObservedAt) >= Date.parse(active.lastObservedAt)) localStorage.setItem(activeKey, JSON.stringify(merged));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(VIEWING_HISTORY_CHANGED));
    clearTimeout(timer); timer = setTimeout(() => void flushViewingHistory(owner), 300);
  } catch { /* A storage failure must not interrupt media playback. */ }
}
export function flushViewingHistory(owner = viewingOwner()) {
  if (!owner) return Promise.resolve(false);
  if (running.has(owner)) return running.get(owner);
  const work = (async () => {
    let snapshot; try { snapshot = pendingViewings(owner); } catch { return false; }
    for (let offset = 0; offset < snapshot.length; offset += 10) {
      const entries = snapshot.slice(offset, offset+10);
      try {
        const response = await fetch("/api/v1/viewing-history", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ expectedUserId: owner, items: entries.map(entry => entry.item) }), keepalive: true, signal: AbortSignal.timeout(10000) });
        if (!response.ok) return false;
        // A save made while the request was in flight must survive its ack.
        for (const entry of entries) if (localStorage.getItem(entry.key) === entry.value) localStorage.removeItem(entry.key);
      } catch { return false; }
    }
    return true;
  })().finally(() => running.delete(owner));
  running.set(owner, work); return work;
}

export function createViewingTracker(context, options = {}) {
  const media = viewingMedia(context);
  if (!media) return { ready:Promise.resolve(),observe(){},finish(){},flush:()=>Promise.resolve(false) };
  let owner = options.owner || viewingOwner(), candidate = null, current = null, finished = false, stream = null, sequence = 0;
  // Prefetch is read-only: opening a player is not a viewing. Once actual play
  // selects an identity, a late lookup cannot rewrite or merge that identity.
  const ready = (async () => {
    try {
      if (!owner) {
        const session = await fetch("/api/v1/auth/session", { cache: "no-store", signal: AbortSignal.timeout(2000) });
        if (!session.ok) return; owner = (await session.json()).user?.id || null;
      }
      if (!owner || options.restart) return;
      try { candidate = JSON.parse(localStorage.getItem(`${ACTIVE}${owner}:${media.mediaKey}`) || "null"); } catch { /* No cached continuation. */ }
      const response = await fetch(`/api/v1/viewing-history?expectedUserId=${encodeURIComponent(owner)}&key=${encodeURIComponent(media.mediaKey)}&limit=1`, { cache: "no-store", signal: AbortSignal.timeout(2000) });
      if (response.ok) { const payload = await response.json(); if (payload.userId === owner && !current) candidate = payload.items?.[0] || null; }
    } catch { /* Offline starts keep their own stable identity; never guess a late merge. */ }
  })();
  function observe(completed = false, at = new Date().toISOString()) {
    if (!owner) { void ready.then(() => { if (owner) observe(completed, at); }); return; }
    if (!current || finished) {
      const continuation = !finished && !options.restart && candidate?.origin === "playback" && !candidate.completed && candidate.mediaKey === media.mediaKey;
      current = { ...media, viewingId: continuation ? candidate.viewingId : crypto.randomUUID(), origin: "playback",
        firstObservedAt: continuation && Date.parse(candidate.firstObservedAt) < Date.parse(at) ? candidate.firstObservedAt : at, lastObservedAt: at, completed: false };
      finished = false;
      stream = crypto.randomUUID(); sequence = 0;
    }
    current = { ...current, lastObservedAt: at, completed: current.completed || completed };
    queueViewing(owner, current);
  }
  function finish(at = new Date().toISOString()) {
    if (!owner) { void ready.then(() => { if (owner) finish(at); }); return; }
    if (!finished) { observe(true, at); finished = true; }
  }
  function measure(startedAt, endedAt) {
    if (!owner) { void ready.then(() => { if (owner) measure(startedAt,endedAt); }); return; }
    if (!current || finished) return;
    // Measurement's playing listener runs first; its anchor can precede the
    // history listener by a millisecond. Keep the true measured start.
    if (Date.parse(startedAt)<Date.parse(current.firstObservedAt)) current={...current,firstObservedAt:startedAt};
    observe(false,endedAt);
    queueWatchTime(owner,{viewing:{...current,metadata:{...current.metadata}},streamId:stream,sequence:++sequence,startedAt,endedAt});
  }
  return { ready, observe, finish, measure, async flush() { const [history,time]=await Promise.all([flushViewingHistory(owner),flushWatchTime(owner)]);return history&&time; } };
}
export function attachViewingTracker(media, tracker, options = {}) {
  // Register measurement boundaries before history completion changes the viewing ID.
  const measurement=attachWatchMeasurement(media,(start,end)=>tracker.measure?.(start,end));
  let last = 0, lastPosition = media.currentTime, lastFrame = null, lastComplete = false, hasPlayed = false, endedView = false;
  const complete = () => options.completed ? options.completed() : media.duration > 0 && media.currentTime / media.duration >= .9;
  const playing = () => { hasPlayed = true; endedView = false; lastFrame = new Date().toISOString(); lastComplete = complete(); tracker.observe(lastComplete,lastFrame); last = Date.now(); lastPosition = media.currentTime; };
  const update = () => {
    if (hasPlayed && !media.paused && !media.seeking && media.readyState >= 3 && media.currentTime !== lastPosition) {
      lastPosition = media.currentTime; lastFrame = new Date().toISOString(); lastComplete = complete();
      if (Date.now()-last>=10000) { tracker.observe(lastComplete,lastFrame); last = Date.now(); }
    }
  };
  const ended = () => { if (!hasPlayed) return; if (!options.finishOnEnded || options.finishOnEnded()) { tracker.finish(); endedView = true; } else void tracker.flush(); };
  const flush = () => { if (hasPlayed && !endedView && lastFrame) tracker.observe(lastComplete,lastFrame); void tracker.flush(); };
  media.addEventListener("playing",playing); media.addEventListener("timeupdate",update); media.addEventListener("ended",ended); media.addEventListener("pause",flush);
  window.addEventListener("pagehide",flush); document.addEventListener("visibilitychange",flush);
  if (options.alreadyPlaying && !media.paused && !media.seeking && media.readyState>=3) { playing();measurement.start(); }
  return () => { measurement.dispose();media.removeEventListener("playing",playing); media.removeEventListener("timeupdate",update); media.removeEventListener("ended",ended); media.removeEventListener("pause",flush); window.removeEventListener("pagehide",flush); document.removeEventListener("visibilitychange",flush); flush(); };
}
export function recordManualViewing(context, owner = viewingOwner(), at = new Date().toISOString()) {
  if (!owner) return;
  const media = viewingMedia(context); if (!media) return;
  queueViewing(owner, { ...media, viewingId: crypto.randomUUID(), origin: "manual", firstObservedAt: at, lastObservedAt: at, completed: true });
}
