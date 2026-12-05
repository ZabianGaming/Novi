"use client";

import { FormEvent, useEffect, useState } from "react";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, renderLibraryPath, SAMPLES, type LibraryLayout, type LibraryMediaType } from "@/modules/library/layout";
import styles from "./settings.module.css";

interface Settings { layout: LibraryLayout; stagingPath: string; keepDefault: "none" | "all"; concurrency: number }

const ROWS: Array<{ mediaType: LibraryMediaType; label: string; note: string }> = [
  { mediaType: "movie", label: "Movies", note: "One folder per film keeps artwork and subtitles beside the media." },
  { mediaType: "series", label: "TV", note: "Season folders keep long-running shows navigable." },
  { mediaType: "audiobook", label: "Audiobooks", note: "Author–title folders with zero-padded chapter files keep multi-file books in listening order." },
];

const TOKENS = "{Title} {Year} {Season} {Episode} {EpisodeTitle} {TvdbId} {ImdbId} {Author} {Chapter} {ChapterTitle} {ext}";

export function LibrarySettings() {
  const [settings, setSettings] = useState<Settings>({ layout: DEFAULT_LIBRARY_LAYOUT, stagingPath: "", keepDefault: "none", concurrency: 2 });
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => { void load(); });
    return () => cancelAnimationFrame(frame);
    async function load() {
      const response = await fetch("/api/v1/library/layout", { cache: "no-store" });
      if (!response.ok) { setMessage("The library layout could not be loaded."); return; }
      setSettings(await response.json() as Settings); setLoaded(true);
    }
  }, []);

  function editRule(mediaType: LibraryMediaType, field: "base" | "folder" | "template", value: string) {
    setSettings((current) => ({ ...current, layout: { ...current.layout, [mediaType]: { ...current.layout[mediaType], [field]: value } } }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setMessage(null);
    const response = await fetch("/api/v1/library/layout", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(settings) });
    const payload = await response.json() as Settings & { detail?: string };
    setMessage(response.ok ? "Library layout saved. New downloads use it immediately." : payload.detail || "The library layout could not be saved.");
    if (response.ok) setSettings({ layout: payload.layout, stagingPath: payload.stagingPath, keepDefault: payload.keepDefault, concurrency: payload.concurrency });
    setSaving(false);
  }

  return <form className={styles.libraryPanel} onSubmit={save} aria-busy={!loaded || saving}>
    {ROWS.map(({ mediaType, label, note }, index) => (
      <section className={styles.libraryRule} key={mediaType} aria-labelledby={`${mediaType}-rule-title`}>
        <div className={styles.libraryHeading}><span aria-hidden="true">{mediaType === "movie" ? "M" : mediaType === "series" ? "TV" : "A"}</span><div><strong id={`${mediaType}-rule-title`}>{label}</strong><small>{note}</small></div></div>
        <div className={styles.libraryFields}>
          <div className={styles.libraryField}>
            <div><label htmlFor={`${mediaType}-base`}>Root folder</label><small>Absolute storage location. Leave blank to use the server default.</small></div>
            <input id={`${mediaType}-base`} value={settings.layout[mediaType].base} onChange={(event) => editRule(mediaType, "base", event.target.value)} placeholder="Server default" spellCheck={false} disabled={!loaded || saving} />
          </div>
          <div className={styles.libraryField}>
            <div><label htmlFor={`${mediaType}-folder`}>Title folder format</label><small>Controls the folder created for each title.</small></div>
            <input id={`${mediaType}-folder`} value={settings.layout[mediaType].folder} onChange={(event) => editRule(mediaType, "folder", event.target.value)} spellCheck={false} disabled={!loaded || saving} />
          </div>
          <div className={styles.libraryField}>
            <div><label htmlFor={`${mediaType}-template`}>File naming format</label><small>Controls the final filename inside the title folder.</small></div>
            <input id={`${mediaType}-template`} value={settings.layout[mediaType].template} onChange={(event) => editRule(mediaType, "template", event.target.value)} spellCheck={false} disabled={!loaded || saving} />
          </div>
        </div>
        <div className={styles.libraryPreview}><span>Example path</span><code>{preview(settings.layout, mediaType, index)}</code></div>
      </section>
    ))}
    <details className={styles.libraryTokens}><summary>Available naming tokens</summary><p><code>{TOKENS}</code></p><small>Add <code>:00</code> to a number token to zero-pad it, for example <code>{"{Season:00}"}</code>.</small></details>
    <section className={styles.libraryOptions} aria-labelledby="download-behavior-title">
      <div className={styles.libraryHeading}><span aria-hidden="true">↓</span><div><strong id="download-behavior-title">Download behavior</strong><small>Server-wide defaults for automatic retention and import capacity.</small></div></div>
      <div className={styles.libraryFields}>
        <div className={styles.libraryField}><div><label htmlFor="staging-path">Staging folder</label><small>Temporary downloads are written here before verification. Use the same volume as the library to avoid cross-volume copies.</small></div><input id="staging-path" value={settings.stagingPath} disabled={!loaded || saving} placeholder="Server default" spellCheck={false} onChange={(event) => setSettings((current) => ({ ...current, stagingPath: event.target.value }))} /></div>
        <div className={styles.libraryField}><div><label htmlFor="keep-default">Keep by default</label><small>Individual title and season settings can override this.</small></div><select id="keep-default" value={settings.keepDefault} disabled={!loaded || saving} onChange={(event) => setSettings((current) => ({ ...current, keepDefault: event.target.value === "all" ? "all" : "none" }))}><option value="none">Only content explicitly marked</option><option value="all">All watched content</option></select></div>
        <div className={styles.libraryField}><div><label htmlFor="concurrency">Simultaneous downloads</label><small>Limit concurrent imports to protect server bandwidth and storage.</small></div><input id="concurrency" type="number" min={1} max={8} value={settings.concurrency} disabled={!loaded || saving} onChange={(event) => setSettings((current) => ({ ...current, concurrency: Number(event.target.value) || 1 }))} /></div>
      </div>
    </section>
    <div className={styles.libraryActions}><p aria-live="polite">{message || "Changes apply to new downloads after saving."}</p><button type="submit" disabled={saving || !loaded}>{saving ? "Saving…" : "Save changes"}</button></div>
  </form>;
}

/** Show the admin the real rendered path, or the real reason it will not render. */
function preview(layout: LibraryLayout, mediaType: LibraryMediaType, index: number) {
  try { return `${layout[mediaType].base || "<server default>"}/${renderLibraryPath(layout, SAMPLES[index])}`; }
  catch (error) { return error instanceof LayoutError ? `Invalid: ${error.message}` : "Invalid template."; }
}
