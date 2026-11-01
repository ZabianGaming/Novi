"use client";

import { useEffect } from "react";
import { syncPlaybackHistory } from "./playback-history";
import { syncListeningProgress } from "./listening-progress";
import { loadOfflineModules } from "./offline-modules";
import { createVisiblePoller } from "./visible-poller";
import { registerOfflineWorker } from "./offline-worker-registration";
import { isTvInterface } from "./tv/interface-model";
import { isInstalledWebos } from "./tv/webos";

/** Cache only the public player shell; account history remains authenticated. */
export function OfflineBridge() {
  useEffect(() => {
    // The TV client streams online. Avoid loading the separate download/offline
    // app (including its static modern-syntax modules) on the TV webview.
    if (isTvInterface(window.location.pathname) || isInstalledWebos(window as Window & { PalmSystem?: { identifier?: string } })) return;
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
    registerOfflineWorker();
    const poller = createVisiblePoller(sync, 60_000);
    return () => poller.dispose();
  }, []);
  return null;
}
