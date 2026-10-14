"use client";

import { useEffect } from "react";
import { syncPlaybackHistory } from "./playback-history";
import { syncListeningProgress } from "./listening-progress";
import { loadOfflineModules } from "./offline-modules";

/** Cache only the public player shell; account history remains authenticated. */
export function OfflineBridge() {
  useEffect(() => {
    let disposed = false;
    async function sync() {
      if (!navigator.onLine || disposed) return;
      void syncListeningProgress().catch(() => undefined);
      try {
        const offline = await loadOfflineModules();
        await offline.syncOfflineProgress();
        if (!disposed) await syncPlaybackHistory();
      } catch { /* The durable outbox remains available in the offline player. */ }
    }
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/offline-sw.js").catch(() => undefined);
    void sync();
    window.addEventListener("online", sync);
    const timer = window.setInterval(sync, 60000);
    return () => { disposed = true; window.clearInterval(timer); window.removeEventListener("online", sync); };
  }, []);
  return null;
}
