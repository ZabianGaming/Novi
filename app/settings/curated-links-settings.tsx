"use client";

import { SavedTitles } from "./saved-titles";
import { useSettingsPane } from "./settings-workspace";
import settings from "./settings.module.css";

export function CuratedLinksSettings() {
  const pane = useSettingsPane();
  return <section className={settings.section}>
    <div className={settings.heading}><h2>Saved versions</h2></div>
    <SavedTitles active={pane === "curated-links"} />
  </section>;
}
