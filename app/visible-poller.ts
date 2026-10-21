/** Refresh only online, visible pages; serialize work and abort it on hide/unmount. */
export function createVisiblePoller(action: (signal: AbortSignal) => Promise<number | null>, retryMs = 30_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  let disposed = false, running = false, refreshWanted = false;
  const available = () => !document.hidden && navigator.onLine;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!disposed && available()) timer = setTimeout(() => void run(), delay);
  };
  const run = async () => {
    if (disposed || running || !available()) return;
    running = true; refreshWanted = false;
    const controller = new AbortController(); request = controller;
    let delay: number | null = retryMs;
    try { delay = await action(controller.signal); }
    catch { /* Retry transient failures while visible; callers retain prior data. */ }
    finally {
      running = false;
      if (request === controller) request = undefined;
      if (refreshWanted) schedule(0);
      else if (delay !== null) schedule(delay);
    }
  };
  const refresh = () => {
    clearTimeout(timer);
    if (disposed) return;
    if (!available()) { refreshWanted = false; request?.abort(); return; }
    if (running) refreshWanted = true;
    else schedule(0);
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
  refresh();
  return { refresh, dispose() {
    disposed = true; clearTimeout(timer); request?.abort();
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("online", refresh);
    window.removeEventListener("offline", refresh);
  } };
}
