"use client";

import { FormEvent, useEffect, useState } from "react";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, renderLibraryPath, SAMPLES, type LibraryLayout, type LibraryMediaType } from "@/modules/library/layout";
import styles from "./settings.module.css";

interface Settings { layout: LibraryLayout; keepDefault: "none" | "all"; concurrency: number }

const ROWS: Array<{ mediaType: LibraryMediaType; label: string; note: string }> = [
  { mediaType: "movie", label: "Movies", note: "One folder per film keeps artwork and subtitles beside the media." },
  { mediaType: "series", label: "TV", note: "Season folders keep long-running shows navigable." },
  { mediaType: "audiobook", label: "Audiobooks", note: "Stored for future use. Novi does not acquire audiobooks yet." },
];

const TOKENS = "{Title} {Year} {Season} {Episode} {EpisodeTitle} {TvdbId} {ImdbId} {Author} {ext}";

export function LibrarySettings() {
  const [settings, setSettings] = useState<Settings>({ layout: DEFAULT_LIBRARY_LAYOUT, keepDefault: "none", concurrency: 2 });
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
    if (response.ok) setSettings({ layout: payload.layout, keepDefault: payload.keepDefault, concurrency: payload.concurrency });
    setSaving(false);
  }

  return <form className={styles.libraryPanel} onSubmit={save}>
    {ROWS.map(({ mediaType, label, note }, index) => (
      <div className={styles.libraryRule} key={mediaType}>
        <div className={styles.libraryHeading}><strong>{label}</strong><small>{note}</small></div>
        <label htmlFor={`${mediaType}-base`}>Base path</label>
        <input id={`${mediaType}-base`} value={settings.layout[mediaType].base} onChange={(event) => editRule(mediaType, "base", event.target.value)} placeholder="Server default" spellCheck={false} />
        <small>Leave blank to use the server&rsquo;s own library folder. The directory must already exist.</small>
        <label htmlFor={`${mediaType}-folder`}>Folder</label>
        <input id={`${mediaType}-folder`} value={settings.layout[mediaType].folder} onChange={(event) => editRule(mediaType, "folder", event.target.value)} spellCheck={false} />
        <label htmlFor={`${mediaType}-template`}>File template</label>
        <input id={`${mediaType}-template`} value={settings.layout[mediaType].template} onChange={(event) => editRule(mediaType, "template", event.target.value)} spellCheck={false} />
        <code className={styles.libraryPreview}>{preview(settings.layout, mediaType, index)}</code>
      </div>
    ))}
    <p className={styles.libraryTokens}>Tokens: <code>{TOKENS}</code><br />Add <code>:00</code> to a number token to zero-pad it, for example <code>{"{Season:00}"}</code>.</p>
    <div className={styles.libraryRule}>
      <label htmlFor="keep-default">Keep by default</label>
      <select id="keep-default" value={settings.keepDefault} onChange={(event) => setSettings((current) => ({ ...current, keepDefault: event.target.value === "all" ? "all" : "none" }))}>
        <option value="none">Keep nothing unless an admin marks it</option>
        <option value="all">Keep everything</option>
      </select>
      <label htmlFor="concurrency">Simultaneous downloads</label>
      <input id="concurrency" type="number" min={1} max={8} value={settings.concurrency} onChange={(event) => setSettings((current) => ({ ...current, concurrency: Number(event.target.value) || 1 }))} />
    </div>
    <div className={styles.libraryActions}><button type="submit" disabled={saving || !loaded}>{saving ? "Saving…" : "Save layout"}</button></div>
    <p aria-live="polite">{message || "Novi renames and files every kept download using these templates."}</p>
  </form>;
}

/** Show the admin the real rendered path, or the real reason it will not render. */
function preview(layout: LibraryLayout, mediaType: LibraryMediaType, index: number) {
  try { return `${layout[mediaType].base || "<server default>"}/${renderLibraryPath(layout, SAMPLES[index])}`; }
  catch (error) { return error instanceof LayoutError ? `Invalid: ${error.message}` : "Invalid template."; }
}
