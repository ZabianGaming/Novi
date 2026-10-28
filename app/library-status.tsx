"use client";
import { useDeploymentCapabilities } from "./deployment-capabilities";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { QualitySummary } from "@/modules/library/quality";
import styles from "./title/title.module.css";

export interface StatusEntry { scope: string; seasonNumber: number | null; episodeNumber: number | null; state: string; quality: QualitySummary; path?: string }

/**
 * One fetch per title page. Availability is advisory, so any failure resolves to
 * an empty list and the page simply shows nothing rather than an error.
 */
export function useLibraryStatus(tvdbId: number, mediaType: "series" | "movie") {
  const { localMedia } = useDeploymentCapabilities();
  const [entries, setEntries] = useState<StatusEntry[]>([]);
  useEffect(() => {
    if (!localMedia) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => { void load(); });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
    async function load() {
      try {
        const response = await fetch(`/api/v1/library/status?tvdbId=${tvdbId}&mediaType=${mediaType}`, { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { entries?: StatusEntry[] };
        if (!cancelled) setEntries(payload.entries ?? []);
      } catch { /* Availability is advisory; the page is still usable without it. */ }
    }
  }, [localMedia, mediaType, tvdbId]);
  return entries;
}

const LibraryStatusContext = createContext<StatusEntry[]>([]);

/**
 * Wraps the server-rendered title page so every row shares one fetch instead of
 * issuing one request per episode.
 */
export function LibraryStatusProvider({ tvdbId, mediaType, children }: { tvdbId: number; mediaType: "series" | "movie"; children: ReactNode }) {
  const entries = useLibraryStatus(tvdbId, mediaType);
  return <LibraryStatusContext.Provider value={entries}>{children}</LibraryStatusContext.Provider>;
}

export function useLibraryEntries() { return useContext(LibraryStatusContext); }

export function entryFor(entries: StatusEntry[], seasonNumber: number | null, episodeNumber: number | null) {
  return entries.find((entry) => entry.seasonNumber === seasonNumber && entry.episodeNumber === episodeNumber) ?? null;
}

export function storedEpisodeCount(entries: StatusEntry[]) {
  return entries.filter((entry) => entry.state === "stored" && entry.episodeNumber !== null).length;
}

export function formatSize(bytes?: number) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return undefined;
  const units = ["B", "KB", "MB", "GB", "TB"]; let size = bytes; let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

/** Show what is on the server and how good it is, or say plainly that it streams. */
export function AvailabilityLine({ entry }: { entry: StatusEntry | null | undefined }) {
  if (!entry || entry.state !== "stored") return <span className={styles.availability}>Streams on demand</span>;
  const parts = ["✓ Local file", entry.quality.resolution, entry.quality.videoCodec, entry.quality.audio, formatContainer(entry.quality.container), formatSize(entry.quality.sizeBytes)].filter(Boolean);
  return <span className={styles.availabilityStored} title={entry.path}>{parts.join(" · ")}</span>;
}

function formatContainer(value?: string) {
  if (!value) return undefined; const normalized = value.toLowerCase();
  if (normalized.includes("matroska")) return "MKV";
  if (normalized.includes("mp4") || normalized.includes("mov")) return "MP4";
  if (normalized.includes("mpegts")) return "MPEG-TS";
  if (normalized.includes("avi")) return "AVI";
  if (normalized.includes("webm")) return "WebM";
  return value.split(",")[0].toUpperCase();
}
