"use client";
import { useState } from "react";
import type { ActionTitle, RequestTarget } from "../acquisition-client";
import { MobileIcon } from "../mobile-icon";
import { readDownloads, writeDownloads } from "./store";
import styles from "./downloads.module.css";

export function DownloadButton({ title, target, iconOnly = false, className }: { title: ActionTitle; target: RequestTarget; iconOnly?: boolean; className?: string }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function queue() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/auth/session", { cache: "no-store" });
      const value = await response.json() as { user?: { id: string } };
      if (!response.ok || !value.user) throw new Error("Sign in to download this title.");
      const items = readDownloads(value.user.id);
      if (items.length >= 50) throw new Error("Remove old downloads before adding more.");
      writeDownloads(value.user.id, [...items, { id: crypto.randomUUID(), title, target, state: "queued", detail: "Queued for download.", received: 0, total: null, progress: null, createdAt: new Date().toISOString() }]);
      window.location.assign("/downloads");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not queue this download."); setBusy(false); }
  }
  return <div data-novi-download-action="" data-episode-download={target.kind === "episode" ? "" : undefined} className={styles.downloadAction}><button data-title-icon={iconOnly ? "download" : undefined} type="button" className={className || styles.queueButton} aria-label={busy ? `Opening downloads for ${target.episodeName || title.name}` : `Download ${target.episodeName || title.name}`} title={busy ? "Opening Downloads…" : "Download"} disabled={busy} onClick={() => void queue()}><MobileIcon name="download" />{!iconOnly ? <span data-download-label>{busy ? "Opening Downloads…" : target.kind === "episode" ? "Download" : "Download to Files"}</span> : null}</button>{error ? <small role="alert">{error}</small> : null}</div>;
}
