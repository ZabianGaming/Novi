/** Optional caching must not take down sign-in in restricted TV app webviews.
 * Some engines expose the property but throw while reading it or registering. */
export function registerOfflineWorker(nav: Pick<Navigator, "serviceWorker"> = navigator) {
  try {
    const worker = nav.serviceWorker;
    if (worker && typeof worker.register === "function") {
      void Promise.resolve(worker.register("/offline-sw.js")).catch(() => undefined);
    }
  } catch { /* Offline caching is unavailable; online Novi remains usable. */ }
}
