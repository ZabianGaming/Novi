"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { displayMode, displayModeEvent, displayModeKey, isTvBrowser } from "./tv/navigation";
import { refreshTvBrowse } from "./tv/home-cache";
import { installTvRemote } from "./tv/remote";
import { installedWebosBack, installWebosLifecycle, isInstalledWebos } from "./tv/webos";
import { isTvInterface } from "./tv/interface-model";
import styles from "./account/user-settings.module.css";
import { TvExitPrompt } from "./tv/recovery-screen";
import { tvModeEvent } from "./tv/mode";

function savedMode() { try { return displayMode(localStorage.getItem(displayModeKey)); } catch { return "auto" as const; } }
export function TvBrowserBridge() {
  const [exit,setExit]=useState(false);
  const pathname=usePathname();
  useEffect(() => {
    const installed = isInstalledWebos(window as Window & { PalmSystem?: { identifier?: string } });
    const tv = isTvInterface(pathname);
    document.documentElement.setAttribute("data-novi-tv-interface", String(tv));
    document.documentElement.setAttribute("data-novi-webos-app", String(installed));
    const lifecycle = installed ? installWebosLifecycle(document) : undefined;
    let dispose: (() => void) | undefined;
    const update = () => {
      dispose?.(); dispose = undefined;
      const enabled = tv || installed || isTvBrowser(navigator.userAgent, savedMode());
      document.documentElement.setAttribute("data-novi-tv", String(enabled));
      if (enabled) dispose = installTvRemote(document, installed ? () => installedWebosBack(window,()=>setExit(true)) : undefined);
      window.dispatchEvent(new Event(tvModeEvent));
    };
    update();
    // Revalidate mounted browse rows on Back without discarding their rendered shell.
    const restored = (event: PageTransitionEvent) => { if (tv && event.persisted && !refreshTvBrowse()) window.location.reload(); };
    window.addEventListener("pageshow", restored);
    const storage = (event: StorageEvent) => { if (event.key === displayModeKey || event.key === null) update(); };
    window.addEventListener(displayModeEvent, update); window.addEventListener("storage", storage);
    // Display mode belongs to the document, including between bridge mounts.
    return () => { dispose?.(); lifecycle?.(); window.removeEventListener("pageshow", restored); window.removeEventListener(displayModeEvent, update); window.removeEventListener("storage", storage); };
  }, [pathname]);
  return exit ? <TvExitPrompt onClose={()=>setExit(false)}/> : null;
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
  return <section className={styles.section} aria-labelledby="tv-display-heading">
    <h2 id="tv-display-heading">Display and remote</h2>
    <p>Choose the layout for this browser. This device-specific preference saves automatically here.</p>
    <div className={styles.rows}><div className={styles.row}><div className={styles.copy}><label htmlFor="tv-display-mode">Display mode</label><p id="tv-display-help">TV layout uses larger navigation buttons and arrow-key focus. Use OK to select and Back to close menus when supported by the browser.</p></div><div className={styles.control}><select id="tv-display-mode" aria-describedby="tv-display-help" value={mode} onChange={event => change(event.target.value)}><option value="auto">Automatic</option><option value="tv">TV</option><option value="standard">Standard</option></select></div></div></div>
    {message ? <p role="status">{message}</p> : null}
  </section>;
}
