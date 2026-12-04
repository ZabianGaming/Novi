"use client";
import { useDeploymentCapabilities } from "./deployment-capabilities";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { QualitySummary } from "@/modules/library/quality";

interface StatusEntry { scope: string; seasonNumber: number | null; episodeNumber: number | null; state: string; quality: QualitySummary; path?: string }

/**
 * One fetch per title page. Availability is advisory, so any failure resolves to
 * an empty list and the page simply shows nothing rather than an error.
 */
function useLibraryStatus(tvdbId: number, mediaType: "series" | "movie") {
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
