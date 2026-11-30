import { PROFILE_KEY, load, store, contextKey, validContext, matchFile, progressRecord, queueProgress, trackablePlayback, completedPlayback, resumePosition as savedPosition } from "./offline-core.js";
import { refreshOfflineProfile, syncOfflineProgress } from "./offline-sync.js";
import { recoveryTarget, startOfflineRecovery } from "./offline-recovery.js";
import { attachViewingTracker, createViewingTracker, pendingViewings } from "./viewing-history-core.js";
import { pendingWatchTime } from "./watch-time-core.js";
import {resumeAllowed,resumeGeneration} from "./resume-core.js";

const element = (id) => document.getElementById(id);
const video = element("video");
let profile = readProfile();
let owner = profile?.id || "guest";
let fileKey = null, objectUrl = null, context = null, initialized = false, dirty = false, lastSave = 0, restoring = false;
let contexts = [];
let detachHistory = null;
function trackMatchedViewing(restart = false) {
  detachHistory?.(); detachHistory = null;
  if (context && owner !== "guest") {
    const tracker = createViewingTracker(context, { owner, restart });
    detachHistory = attachViewingTracker(video, tracker, { alreadyPlaying: true });
    // Changing a match is not viewing. An already-playing file records only
    // after matching; no earlier local resume snapshot is imported as history.
  }
}
const target = recoveryTarget(window.location);
element("recovery").hidden = !target;
if (target) element("retry-novi").href = target;
let cancelRecovery = () => {}, choseOfflineFile = false;
function recoverConnection() {
  cancelRecovery();
  if (!target || choseOfflineFile || fileKey) return;
  cancelRecovery = startOfflineRecovery({ target, location: window.location, storage: { getItem: key => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value) }, fetchStatus: (...args) => fetch(...args), onStatus: message => { element("recovery-status").textContent = message; }, canNavigate: () => !fileKey && !choseOfflineFile, onlineTarget: window });
}
recoverConnection();
element("file").addEventListener("click", () => { choseOfflineFile = true; cancelRecovery(); });
window.addEventListener("pagehide", () => cancelRecovery());
window.addEventListener("pageshow", event => { if (event.persisted) recoverConnection(); });
const label = (item) => `${item.name}${item.mediaType === "series" ? ` · S${item.seasonNumber} E${item.episodeNumber}${item.episodeName ? ` · ${item.episodeName}` : ""}` : item.year ? ` (${item.year})` : ""}`;
function readProfile() { try { return JSON.parse(localStorage.getItem(PROFILE_KEY)); } catch { return null; } }
function notice(message) { element("status").textContent = message; }
function updateStatus() {
  element("connection").textContent = navigator.onLine ? "Online connection available" : "Offline";
  element("profile").textContent = owner === "guest" ? "Local playback only. Sign in to Novi online first to prepare title matching and sync." : `Progress belongs to ${profile?.name || "your last signed-in account"}.`;
  const count = Object.keys(load(owner, "pending")).length;
  let historyCount=0, timeCount=0; try { historyCount=pendingViewings(owner).length;timeCount=pendingWatchTime(owner).length; } catch { /* Storage unavailable. */ }
  element("pending").textContent = count || historyCount || timeCount ? `${count} progress record(s), ${historyCount} viewing record(s) and ${timeCount} watch-time contribution(s) waiting to sync.` : "No offline changes waiting.";
}
function resumePosition(savedContext) {
  const local = load(owner, "files")[fileKey];
  const known = savedContext && load(owner, "known-progress")[contextKey(savedContext)];
  const k=savedContext?contextKey(savedContext):null;
  return savedPosition(resumeAllowed(owner,local,k)?local:null,resumeAllowed(owner,known,k)?known:null);
}
function seekResume() {
  if (!initialized || dirty) return;
  const position = resumePosition(context);
  if (position > 0 && Number.isFinite(video.duration)) {
    const target = Math.min(position, Math.max(0, video.duration - 1));
    if (Math.abs(video.currentTime - target) > .1) { restoring = true; video.currentTime = target; }
  }
}
function save() {
  if (!fileKey || !initialized || !dirty || !Number.isFinite(video.duration)) return;
  try {
    const watchedAt = new Date().toISOString();
    const local = { positionSeconds: video.currentTime, durationSeconds: video.duration, completed: completedPlayback(video.currentTime, video.duration, video.ended), watchedAt, context,resumeGeneration:context?.resumeGeneration??0 };
    if(context&&!resumeAllowed(owner,local,contextKey(context)))return;
    if (!trackablePlayback(local)) return;
    const files = load(owner, "files"); files[fileKey] = local;
    // Keep recent associations bounded; the media itself remains in Files.
    store(owner, "files", Object.fromEntries(Object.entries(files).sort((a, b) => Date.parse(b[1].watchedAt) - Date.parse(a[1].watchedAt)).slice(0, 200)));
    if (context && owner !== "guest") {
      const record = progressRecord(context, video.currentTime, video.duration, video.ended, watchedAt);
      queueProgress(owner, record);
      const known = load(owner, "known-progress"); known[record.key] = record; store(owner, "known-progress", known);
    }
    dirty = false; lastSave = Date.now();
    element("progress").textContent = `Saved at ${clock(video.currentTime)}${context ? ` · ${label(context)}` : " · local resume only"}.`;
    updateStatus();
  } catch { notice("Device storage is unavailable or full. Playback works, but progress could not be saved."); }
}
function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0)), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), rest = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
function closeVideo() {
  detachHistory?.(); detachHistory = null;
  save(); video.pause(); video.removeAttribute("src"); video.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null; fileKey = null; context = null; initialized = false; dirty = false; restoring = false;
  element("playback").hidden = true; element("mapping").hidden = true;
}
element("file").addEventListener("change", (event) => {
  const file = event.target.files?.[0]; if (!file) return;
  choseOfflineFile = true; cancelRecovery();
  closeVideo();
  profile = readProfile(); owner = profile?.id || "guest";
  fileKey = JSON.stringify([file.name, file.size, file.lastModified]);
  contexts = Object.values(load(owner, "library")).filter(validContext);
  const saved = load(owner, "files")[fileKey]?.context;
  context = validContext(saved) ? saved : null;
  if(context)context={...context,resumeGeneration:resumeGeneration(owner,contextKey(context))};
  trackMatchedViewing();
  if (context && !contexts.some((item) => contextKey(item) === contextKey(context))) contexts.push(context);
  const matches = matchFile(file.name, contexts);
  const select = element("context"); select.replaceChildren(new Option("Local playback only", ""));
  for (const item of contexts) select.add(new Option(label(item), contextKey(item)));
  select.value = context ? contextKey(context) : matches.length === 1 ? contextKey(matches[0]) : "";
  element("match-note").textContent = context ? `Saved match: ${label(context)}. You can change it below.` : matches.length === 1 ? "A filename match was found. Confirm it before syncing progress." : matches.length > 1 ? "This filename is ambiguous. Choose the correct title before syncing." : "No filename match found. Choose a known title, or play with local resume only. Open Downloads online first to prepare matching metadata.";
  element("mapping").hidden = false; element("playback").hidden = false;
  element("filename").textContent = file.name; element("progress").textContent = "";
  objectUrl = URL.createObjectURL(file); video.src = objectUrl;
  notice("File opened locally. Press Play to watch; use Confirm match to enable account progress sync.");
  event.target.value = ""; updateStatus();
});
element("confirm").addEventListener("click", () => {
  context = contexts.find((item) => contextKey(item) === element("context").value) || null;
  if(context)context={...context,resumeGeneration:resumeGeneration(owner,contextKey(context))};
  trackMatchedViewing();
  seekResume();
  // Matching alone is not viewing: preserve the watch timestamp and completion.
  const files = load(owner, "files");
  const previous = files[fileKey];
  files[fileKey] = { ...previous, context };
  try {
    store(owner, "files", files);
    if (previous?.watchedAt && context && owner !== "guest" && resumeAllowed(owner,previous,contextKey(context))) queueProgress(owner, progressRecord(context, previous.positionSeconds, previous.durationSeconds, previous.completed, previous.watchedAt));
  } catch { notice("The match could not be saved. Device storage is unavailable."); return; }
  notice(context ? `Matched to ${label(context)}. Progress will sync for this account.` : "Playing without a title match; resume stays on this device.");
});
video.addEventListener("loadedmetadata", () => { initialized = true; seekResume(); });
video.addEventListener("timeupdate", () => { if (!video.paused && initialized) { dirty = true; if (Date.now() - lastSave >= 5000) save(); } });
video.addEventListener("seeked", () => { if (restoring) { restoring = false; return; } if (initialized) { dirty = true; save(); } });
video.addEventListener("pause", save);
video.addEventListener("ended", () => { dirty = true; save(); });
video.addEventListener("play", () => { element("toggle").textContent = "Pause"; });
video.addEventListener("pause", () => { element("toggle").textContent = "Play"; });
video.addEventListener("error", () => notice("This file could not be played. Try an MP4 downloaded through Novi (H.264 video and AAC audio), or open it in VLC."));
element("toggle").addEventListener("click", () => { if (video.paused) void video.play().catch(() => notice("Playback could not start. Try the video's Play control.")); else video.pause(); });
for (const [id, offset] of [["back", -15], ["forward", 15]]) element(id).addEventListener("click", () => { if (initialized) { video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + offset)); dirty = true; save(); } });
element("restart").addEventListener("click", () => { if (initialized) { video.currentTime = 0; trackMatchedViewing(true); dirty = true; save(); } });
element("close").addEventListener("click", () => { closeVideo(); notice("Select a video to begin."); });
window.addEventListener("pagehide", save);
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
async function sync() {
  save(); element("sync").disabled = true;
  try { const result = await syncOfflineProgress(owner === "guest" ? undefined : owner); notice(result.detail); if (!fileKey) { profile = readProfile(); owner = profile?.id || "guest"; } }
  catch (error) { notice(!navigator.onLine || error instanceof TypeError ? "Novi could not be reached. Your progress stays on this device until you reconnect." : error.message); }
  finally { element("sync").disabled = false; updateStatus(); }
}
element("sync").addEventListener("click", sync);
window.addEventListener("online", sync); window.addEventListener("offline", updateStatus);
setInterval(() => { if (navigator.onLine && Object.keys(load(owner, "pending")).length) void sync(); }, 60000);
updateStatus();
if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/offline-sw.js").then(() => navigator.serviceWorker.ready).then(() => notice("Offline player is ready on this device. Select a video to begin.")).catch(() => notice("Offline setup failed. Reopen this page online to try again."));
if (navigator.onLine) void refreshOfflineProfile().then(() => { if (!fileKey) { profile = readProfile(); owner = profile?.id || "guest"; updateStatus(); } return sync(); }).catch(() => updateStatus());
