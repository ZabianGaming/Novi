"use client";

import { useEffect } from "react";
import { syncPlaybackHistory } from "./playback-history";
import { syncListeningProgress } from "./listening-progress";
import { loadOfflineModules } from "./offline-modules";
import { createVisiblePoller } from "./visible-poller";

/** Cache only the public player shell; account history remains authenticated. */
export function OfflineBridge() {
  useEffect(() => {
    async function sync(signal: AbortSignal) {
      const listening = syncListeningProgress().catch(() => false);
      try {
        const offline = await loadOfflineModules();
        if (signal.aborted) return null;
        const result = await offline.syncOfflineProgress();
        if (!signal.aborted) await syncPlaybackHistory(result.history);
        const listeningSynced = await listening;
        return !listeningSynced || result.pending || result.synced || result.historySynced === false || result.watchTimeSynced === false ? 60_000 : 5 * 60_000;
      } catch { return 60_000; /* The durable outbox remains available for retry. */ }
    }
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/offline-sw.js").catch(() => undefined);
    const poller = createVisiblePoller(sync, 60_000);
    return () => poller.dispose();
  }, []);
  return null;
}
