type FullscreenRoot = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };

/** Invoke from the Play gesture, before acquisition can consume its activation. */
export function requestTvPlaybackFullscreen(doc: Document = document): () => void {
  const root = doc.documentElement as FullscreenRoot;
  const screen = doc as FullscreenDocument;
  const current = () => doc.fullscreenElement || screen.webkitFullscreenElement;
  if (root.dataset.noviTv !== "true" || current()) return () => undefined;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!request) return () => undefined;
  let released = false, owned = false;
  const exit = () => {
    if (!owned || current() !== root) return;
    owned = false;
    try { const leave = doc.exitFullscreen || screen.webkitExitFullscreen; void Promise.resolve(leave?.call(doc)).catch(() => undefined); }
    catch { /* Exiting fullscreen must not block closing playback. */ }
  };
  try {
    // The root is visible during preparation and contains the later modal player.
    // Requesting a hidden player/dialog here would be rejected by the browser.
    const result = request.call(root);
    void Promise.resolve(result).then(() => { owned = current() === root; if (released) exit(); }, () => undefined);
  } catch { /* Unsupported or denied fullscreen must not interrupt acquisition. */ }
  return () => { released = true; exit(); };
}
