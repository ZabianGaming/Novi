"use client";

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import styles from "./settings-workspace.module.css";

const groups = [
  { name: "General", items: [["overview", "Overview"], ["setup", "Application setup"], ["accounts", "Accounts & access"], ["devices", "Devices"], ["network-connections", "Network & connections"]] },
  { name: "Library", items: [["library", "Folders & naming"], ["storage", "Storage"]] },
  { name: "Providers", items: [["metadata", "Metadata"], ["indexers", "Indexers"], ["torbox", "TorBox"], ["profiles", "Search profiles"], ["subtitles", "Subtitles"]] },
  { name: "Playback", items: [["playback-transcoding", "Playback & transcoding"], ["playback-runtime", "Sessions & transcodes"]] },
  { name: "Maintenance", items: [["tasks", "Tasks"], ["backups", "Backups"]] },
  { name: "Diagnostics", items: [["activity", "Activity"], ["system", "System health"]] },
] as const;
const labels = new Map<string, string>(groups.flatMap((group) => group.items.map(([id, label]) => [id, label] as [string, string])));
const ActivePane = createContext("overview");
function selectedPane() { const id = window.location.hash.slice(1); return labels.has(id) ? id : "overview"; }
function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener); window.addEventListener("popstate", listener);
  return () => { window.removeEventListener("hashchange", listener); window.removeEventListener("popstate", listener); };
}

export function SettingsWorkspace({ children }: { children: ReactNode }) {
  const active = useSyncExternalStore(subscribe, selectedPane, () => "overview");
  const pane = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.matchMedia("(min-width:721px)").matches) sidebar.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function select(id: string) {
    if (active === id) return;
    window.history.pushState(null, "", `#${id}`);
    window.dispatchEvent(new Event("hashchange"));
    pane.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <ActivePane.Provider value={active}><div className={styles.workspace}>
    <aside ref={sidebar} className={styles.sidebar}><h1>System settings</h1><nav aria-label="Settings sections">
      {groups.map((group) => <div className={styles.group} key={group.name}><h2>{group.name}</h2>{group.items.map(([id, label]) => <a href={`#${id}`} key={id} aria-current={active === id ? "page" : undefined} onClick={(event) => { event.preventDefault(); select(id); }}>{label}</a>)}</div>)}
    </nav><label className={styles.mobileSelect}>Settings section<select value={active} onChange={(event) => select(event.target.value)}>{groups.map((group) => <optgroup key={group.name} label={group.name}>{group.items.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label></aside>
    <div ref={pane} className={styles.content}>{children}</div>
  </div></ActivePane.Provider>;
}

/** Hide rather than unmount panes so switching does not discard unsaved edits. */
export function SettingsPanel({ id, children }: { id: string; children: ReactNode }) {
  const active = useContext(ActivePane);
  return <div className={styles.panel} hidden={active !== id} role="region" aria-label={labels.get(id) || id}>{children}</div>;
}
