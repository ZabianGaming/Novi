/** One timer, single-flight work, and a wake that cannot be lost during a pass. */
export function createDemandPoller(operation, { idleMs = 15 * 60_000, retryMs = 30_000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null; let running = false; let stopped = false; let pendingWake = false;
  const schedule = (delay) => {
    if (stopped) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => { timer = null; void run(); }, delay);
    timer?.unref?.();
  };
  const run = async () => {
    if (running || stopped) return;
    running = true; pendingWake = false;
    let delay = retryMs;
    try { const requested = await operation(); delay = Number.isFinite(requested) && requested > 0 ? requested : idleMs; }
    catch { /* Operations report safe errors; retry without a tight failure loop. */ }
    finally { running = false; schedule(pendingWake ? 0 : delay); }
  };
  return {
    wake() { if (stopped) return; if (running) pendingWake = true; else schedule(0); },
    stop() { stopped = true; if (timer !== null) clearTimer(timer); timer = null; },
  };
}
