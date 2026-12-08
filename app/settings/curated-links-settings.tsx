"use client";

import { useState } from "react";
import { SavedMediaSettings } from "./saved-media-settings";
import { AllSavedMediaSettings } from "./all-saved-media";
import { AutomaticCuratedLinksSettings } from "./automatic-picks-settings";
import savedStyles from "./saved-media.module.css";
import { useSettingsPane } from "./settings-workspace";
import settings from "./settings.module.css";

export function CuratedLinksSettings() {
  const pane = useSettingsPane();
  const [tab, setTab] = useState<"movie" | "series" | "manual" | "automatic">("movie");
  return <section className={settings.section}>
    <div className={settings.heading}><h2>Saved versions</h2><span>Choose exact movie and episode files, set a preferred edition, and protect shared torrents independently.</span></div>
    <div className={savedStyles.tabs} role="group" aria-label="Saved version sections">{([["movie", "Movies"], ["series", "TV shows"], ["manual", "All manually saved"], ["automatic", "Automatic picks"]] as const).map(([id, name]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{name}</button>)}</div>
    <div hidden={tab !== "movie"}><SavedMediaSettings mediaType="movie" /></div>
    <div hidden={tab !== "series"}><SavedMediaSettings mediaType="series" /></div>
    <div hidden={tab !== "manual"}><AllSavedMediaSettings active={tab === "manual"} /></div>
    <div hidden={tab !== "automatic"}><AutomaticCuratedLinksSettings active={pane === "curated-links"} /></div>
  </section>;
}