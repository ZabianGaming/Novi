"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { displayMode, displayModeEvent, displayModeKey, isTvBrowser } from "./tv/navigation";
import { installTvRemote } from "./tv/remote";
import styles from "./account/account.module.css";

function savedMode() { try { return displayMode(localStorage.getItem(displayModeKey)); } catch { return "auto" as const; } }
export function TvBrowserBridge() {
  useEffect(() => {
    let dispose: (() => void) | undefined;
    const update = () => {
      dispose?.(); dispose = undefined;
      const enabled = isTvBrowser(navigator.userAgent, savedMode());
      document.documentElement.setAttribute("data-novi-tv", String(enabled));
      if (enabled) dispose = installTvRemote();
    };
    update();
    const storage = (event: StorageEvent) => { if (event.key === displayModeKey || event.key === null) update(); };
    window.addEventListener(displayModeEvent, update); window.addEventListener("storage", storage);
    // Display mode belongs to the document, including between bridge mounts.
    return () => { dispose?.(); window.removeEventListener(displayModeEvent, update); window.removeEventListener("storage", storage); };
  }, []);
  return null;
}
function subscribeMode(update: () => void) {
  window.addEventListener(displayModeEvent, update); window.addEventListener("storage", update);
  return () => { window.removeEventListener(displayModeEvent, update); window.removeEventListener("storage", update); };
}
export function TvDisplaySettings() {
  const mode = useSyncExternalStore(subscribeMode, savedMode, () => "auto");
  const [message, setMessage] = useState("");
  function change(value: string) {
    const next = displayMode(value);
    try { localStorage.setItem(displayModeKey, next); setMessage("Display preference saved for this browser."); window.dispatchEvent(new Event(displayModeEvent)); }
    catch { setMessage("This browser could not save the preference. Automatic TV detection remains active."); }
  }
  return <section className={styles.streaming} aria-labelledby="tv-display-heading">
    <h2 id="tv-display-heading">Display and remote</h2>
    <p>TV layout uses compact media rows, larger navigation buttons and arrow-key focus. This preference applies only to this browser.</p>
    <label>Display mode<select value={mode} onChange={event => change(event.target.value)}><option value="auto">Automatic</option><option value="tv">TV</option><option value="standard">Standard</option></select></label>
    <p>On TV, use arrows to move, OK to select, and Back to close an open menu or player when the browser delivers that key. Small pointer movements still count as a click; longer drags remain unchanged.</p>
    {message ? <p role="status">{message}</p> : null}
  </section>;
}
