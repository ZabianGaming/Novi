import { PROFILE_KEY, load, store, downloadContexts, validContext, contextKey, choosePending, pendingSnapshot, acknowledgeProgress } from "./offline-core.js";
import { flushViewingHistory } from "./viewing-history-core.js";
import { flushWatchTime } from "./watch-time-core.js";
import {applyResumeFences} from "./resume-core.js";
let busy = false;
export async function refreshOfflineProfile() {
  const response = await fetch("/api/v1/auth/session", { cache: "no-store" });
  if (!response.ok) throw new Error("Sign in to prepare or sync offline progress.");
  const session = await response.json();
  if (!session.user) { localStorage.removeItem(PROFILE_KEY); throw new Error("Sign in to sync offline progress."); }
  const user = { id: session.user.id, name: session.user.displayName };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(user));
  const readStartedAt = Date.now();
  const progressResponse = await fetch(`/api/v1/playback/progress?expectedUserId=${encodeURIComponent(user.id)}`, { cache: "no-store" });
  if (!progressResponse.ok) throw new Error("Playback history is unavailable; offline progress is still saved.");
  const payload = await progressResponse.json();
  if (payload.userId !== user.id) throw new Error("Account changed. Offline progress was kept for retry.");
  applyResumeFences(user.id,payload.resumeStates);
  const progress = Array.isArray(payload.items) ? payload.items : [];
  let downloads = [];
  try { downloads = JSON.parse(localStorage.getItem(`novi:device-downloads:v1:${user.id}`) || "[]"); } catch { /* Empty library. */ }
  const previous = load(user.id, "library");
  const library = new Map(Object.values(previous).filter(validContext).map((item) => [contextKey(item), item]));
  for (const item of [...progress.filter(validContext), ...downloadContexts(downloads)]) library.set(contextKey(item), { ...library.get(contextKey(item)), ...item });
  store(user.id, "library", Object.fromEntries(library));
  const known = Object.fromEntries(progress.map((item) => [item.key, item]));
  store(user.id, "known-progress", known);
  return { user, progress, resumeStates: payload.resumeStates, readStartedAt };
}
export async function syncOfflineProgress(expectedOwner) {
  if (busy) return { detail: "Sync already running." }; busy = true;
  try {
    let cachedOwner = expectedOwner;
    try { cachedOwner ||= JSON.parse(localStorage.getItem(PROFILE_KEY) || "null")?.id; } catch { /* No cached owner. */ }
    if (cachedOwner) await Promise.all([flushViewingHistory(cachedOwner),flushWatchTime(cachedOwner)]);
    const { user, progress, resumeStates, readStartedAt } = await refreshOfflineProfile();
    if (expectedOwner && expectedOwner !== user.id) return { detail: "A different account is signed in. Your offline progress stays with its original account." };
    const snapshot = pendingSnapshot(user.id); const selected = choosePending(snapshot.items, progress);
    for (let offset = 0; offset < selected.length; offset += 100) {
      // Recheck identity for every batch; do not let a login change transfer ownership.
      const check = await fetch("/api/v1/auth/session", { cache: "no-store" });
      if (!check.ok || (await check.json()).user?.id !== user.id) throw new Error("Account changed. Offline progress was kept for retry.");
      const response = await fetch("/api/v1/playback/progress/bulk", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: selected.slice(offset, offset + 100), removedKeys: [], expectedUserId: user.id }) });
      if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to sync. Your progress is still saved." : "Sync failed. Your progress is still saved for retry.");
      const saved=await response.json();applyResumeFences(user.id,saved.resumeStates);
    }
    acknowledgeProgress(snapshot);
    const historySynced = await flushViewingHistory(user.id);
    const watchTimeSynced = await flushWatchTime(user.id);
    const detail = selected.length ? `Synced ${selected.length} offline progress record(s).` : "Progress is up to date; newer server progress is preserved.";
    return { synced: selected.length, pending: Object.keys(pendingSnapshot(user.id).items).length > 0, historySynced, watchTimeSynced, history: selected.length === 0 ? { userId: user.id, items: progress, resumeStates, readStartedAt } : undefined, detail: detail + (historySynced ? "" : " Viewing history stays saved on this device for retry.") + (watchTimeSynced ? "" : " Watch time stays saved on this device for retry.") };
  } finally { busy = false; }
}
