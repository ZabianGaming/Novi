"use client";

import { useEffect } from "react";
import { syncPlaybackHistory } from "./playback-history";

/** Cache only the public player shell; account history remains authenticated. */
export function OfflineBridge() {
  useEffect(() => {
    let disposed = false;
    const path = "/offline-sync.js";
    async function sync() {
      if (!navigator.onLine || disposed) return;
      try {
        const offline = await import(/* @vite-ignore */ path) as { syncOfflineProgress: () => Promise<{ synced?: number }> };
        const result = await offline.syncOfflineProgress();
        if (result.synced && !disposed) await syncPlaybackHistory();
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
