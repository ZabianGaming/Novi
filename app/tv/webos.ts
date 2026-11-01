/** Presentation/lifecycle hint only. Never use native app identity for authorization. */
export function isInstalledWebos(view: { PalmSystem?: { identifier?: string } }) {
  try { return /^org\.novi\.tv(?:\.preview)?(?: |$)/.test(view.PalmSystem?.identifier || ""); }
  catch { return false; /* A restricted native bridge must not crash sign-in. */ }
}

export function installedWebosBack(view: Window) {
  if (view.location.pathname === "/" || view.location.pathname === "/login") {
    if (view.confirm("Exit Novi?")) view.close();
  } else if (view.history.length > 1) view.history.back();
  else view.location.assign("/");
}

/** Pause before the player's visibility handlers save its final position.
 * Returning to the app leaves playback paused until the viewer resumes. */
export function installWebosLifecycle(doc: Document) {
  const hidden = () => {
    if (doc.visibilityState !== "hidden") return;
    doc.querySelectorAll("video").forEach(video => { if (!video.paused) video.pause(); });
  };
  doc.addEventListener("visibilitychange", hidden, true);
  return () => doc.removeEventListener("visibilitychange", hidden, true);
}
