const RETRY_KEY = "novi:offline-navigation-retry:v1";
const COOLDOWN_MS = 60000;

/** An explicitly opened offline player must stay usable while online. */
export function recoveryTarget(location) {
  if (location.pathname === "/offline.html") return null;
  if (!location.pathname.startsWith("/") || location.pathname.startsWith("//")) return "/";
  return `${location.pathname}${location.search || ""}${location.hash || ""}`;
}

export function startOfflineRecovery({ target, location, storage, fetchStatus, onStatus, canNavigate, onlineTarget, delays = [0, 1500, 4000], timeoutMs = 6000 }) {
  let stopped = false, busy = false, controller = null, timer = null, wake = null;
  const cancel = () => { stopped = true; controller?.abort(); clearTimeout(timer); wake?.(); };
  if (!target) return cancel;
  if (new URL(target, location.origin).origin !== location.origin) return cancel;
  const wait = ms => new Promise(resolve => { wake = resolve; timer = setTimeout(resolve, ms); });
  async function run() {
    if (stopped || busy || !canNavigate()) return;
    // If a successful probe is followed by another failed navigation, don't loop.
    try {
      const previous = JSON.parse(storage.getItem(RETRY_KEY) || "null");
      if (previous?.target === target && Date.now() - previous.at < COOLDOWN_MS) { onStatus("Novi has not finished loading. Select Retry Novi, or open a downloaded video."); return; }
    } catch { /* Storage may be disabled; a probe can still report availability. */ }
    busy = true;
    try {
      for (const delay of delays) {
        if (delay) await wait(delay);
        if (stopped || !canNavigate()) return;
        onStatus("Checking Novi… You can still open a downloaded video.");
        controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        try {
          // Probe an uncached public API, not the original URL: an auth callback
          // may contain a one-use code, and a page fetch can itself be slow.
          const response = await fetchStatus("/api/v1/auth/config", { cache: "no-store", credentials: "same-origin", signal: controller.signal });
          const finalUrl = new URL(response.url || "/api/v1/auth/config", location.origin);
          const ready = response.ok && finalUrl.origin === location.origin && response.headers.get("content-type")?.includes("application/json") && (await response.json()).provider === "supabase";
          if (ready && !stopped && canNavigate()) {
            try { storage.setItem(RETRY_KEY, JSON.stringify({ target, at: Date.now() })); }
            catch { onStatus("Novi is available. Select Retry Novi to return."); return; }
            stopped = true;
            onStatus("Novi is available. Opening your page…");
            location.replace(target);
            return;
          }
        } catch { /* A failed probe does not affect local playback or progress. */ }
        finally { clearTimeout(timeout); }
      }
      if (!stopped) onStatus("Novi could not be reached. Select Retry Novi, or open a downloaded video.");
    } finally { busy = false; }
  }
  onlineTarget.addEventListener("online", run);
  void run();
  return () => { cancel(); onlineTarget.removeEventListener("online", run); };
}
