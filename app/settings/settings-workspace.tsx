"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import styles from "./settings-workspace.module.css";
import { preventIndirectTextFieldFocus } from "./text-field-focus";

const groups = [
  { name: "General", items: [["overview", "Overview"], ["setup", "Connections & API Keys"], ["accounts", "Accounts & access"], ["network-connections", "Network & connections"]] },
  { name: "Library", items: [["library", "Folders & naming"], ["curated-links", "Saved versions"]] },
  { name: "Providers", items: [["indexers", "Indexers"], ["torbox", "TorBox"], ["profiles", "Playback quality"]] },
  { name: "Playback", items: [["playback-transcoding", "Playback & transcoding"]] },
  { name: "Maintenance", items: [["maintenance", "Scheduled maintenance"], ["tasks", "Tasks"], ["backups", "Config Backups"]] },
  { name: "Diagnostics", items: [["diagnostics", "Logs"]] },
] as const;
export const localSettingsPanes = new Set(["library", "network-connections", "playback-transcoding", "tasks", "backups"]);
const labels = new Map<string, string>(groups.flatMap((group) => group.items.map(([id, label]) => [id, label] as [string, string])));
const ActivePane = createContext("overview");
const legacyPanes: Record<string, string> = { storage: "library", metadata: "overview", subtitles: "overview", system: "overview", activity: "diagnostics", "playback-runtime": "diagnostics" };
function selectedPane() { const id = window.location.hash.slice(1); return Object.hasOwn(legacyPanes, id) ? legacyPanes[id] : labels.has(id) ? id : "overview"; }
export function useSettingsPane() { return useContext(ActivePane); }
function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener); window.addEventListener("popstate", listener);
  return () => { window.removeEventListener("hashchange", listener); window.removeEventListener("popstate", listener); };
}

export function SettingsWorkspace({ children }: { children: ReactNode }) {
  const { localMaintenance, taskMaintenance } = useDeploymentCapabilities();
  const availableGroups = groups.map(group => ({ ...group, items: group.items.filter(([id]) => localMaintenance || !localSettingsPanes.has(id) || id === "tasks" && taskMaintenance) })).filter(group => group.items.length);
  const selected = useSyncExternalStore(subscribe, selectedPane, () => "overview");
  const active = !localMaintenance && localSettingsPanes.has(selected) && !(selected === "tasks" && taskMaintenance) ? "overview" : selected;
  const pane = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => { if (window.location.hash === "#devices") window.location.replace("/account/settings#devices"); }, []);
  useEffect(() => {
    if (!window.matchMedia("(min-width:721px)").matches) return;
    const container = sidebar.current;
    const selected = container?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!container || !selected) return;
    const bounds = container.getBoundingClientRect(), item = selected.getBoundingClientRect();
    // Scroll only the sidebar; scrollIntoView also moves the page under its header.
    if (item.top < bounds.top) container.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom;
  }, [active]);
  function select(id: string) {
    if (active === id) return;
    window.history.pushState(null, "", `#${id}`);
    window.dispatchEvent(new Event("hashchange"));
    pane.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return <ActivePane.Provider value={active}><div className={styles.workspace}>
    <aside ref={sidebar} className={styles.sidebar}><h1>System Settings</h1><nav aria-label="Settings sections">
      {availableGroups.map((group) => <div className={styles.group} key={group.name}><h2>{group.name}</h2>{group.items.map(([id, label]) => <a href={`#${id}`} key={id} aria-current={active === id ? "page" : undefined} onClick={(event) => { event.preventDefault(); select(id); }}>{label}</a>)}</div>)}
    </nav><label className={styles.mobileSelect}>Settings section<select value={active} onChange={(event) => select(event.target.value)}>{availableGroups.map((group) => <optgroup key={group.name} label={group.name}>{group.items.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label></aside>
    <div ref={pane} className={styles.content} onClickCapture={preventIndirectTextFieldFocus}>{children}</div>
  </div></ActivePane.Provider>;
}

/** Hide rather than unmount panes so switching does not discard unsaved edits. */
export function SettingsPanel({ id, children }: { id: string; children: ReactNode }) {
  const active = useContext(ActivePane);
  const { localMaintenance, taskMaintenance } = useDeploymentCapabilities();
  if (!localMaintenance && localSettingsPanes.has(id) && !(id === "tasks" && taskMaintenance)) return null;
  return <div className={styles.panel} hidden={active !== id} role="region" aria-label={labels.get(id) || id}>{children}</div>;
}
