import type { PlaybackContext } from "./playback-history";

export interface ActionTitle { tvdbId: number; mediaType: "series" | "movie"; name: string; year: string | null; imdbId?: string | null; imageUrl?: string | null; }
export interface RequestTarget { kind: "title" | "season" | "episode"; seasonNumber?: number; episodeNumber?: number; episodeTvdbId?: number; episodeName?: string; }
export interface EpisodeActionTarget extends RequestTarget { kind: "episode"; seasonNumber: number; episodeNumber: number; episodeTvdbId: number; episodeName: string; }

export async function acquireWatch(title: ActionTitle, target: RequestTarget, update: (message: string) => void) {
  update(`Searching indexers for ${scopeLabel(target)}…`);
  const response = await fetch("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(acquisitionBody(title, target)) });
  const payload = await response.json() as { streamHref?: string; detail?: string; jobId?: string | null };
  if (!response.ok) throw new Error(payload.detail || "Novi could not start Watch Now.");
  if (payload.streamHref) return payload.streamHref;
  update(payload.detail || "TorBox is preparing the selected release…");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await delay(3_000);
    const parameters = new URLSearchParams({ title: title.name, mediaType: title.mediaType });
    if (title.year) parameters.set("year", title.year);
    if (payload.jobId) parameters.set("jobId", payload.jobId);
    if (Number.isInteger(target.seasonNumber)) parameters.set("season", String(target.seasonNumber));
    if (Number.isInteger(target.episodeNumber)) parameters.set("episode", String(target.episodeNumber));
    const status = await fetch(`/api/v1/acquisition/watch?${parameters}`, { cache: "no-store" });
    const next = await status.json() as { state?: string; streamHref?: string; detail?: string; progress?: number };
    if (!status.ok) throw new Error(next.detail || "Playback status is unavailable.");
    if (next.state === "incompatible") throw new Error(next.detail || "Novi could not prepare a compatible stream for this release.");
    if (next.streamHref) return next.streamHref;
    update(next.progress === undefined ? next.detail || "TorBox is preparing the release…" : `${next.detail || "TorBox is preparing the release."} ${Math.round(next.progress * 100)}%`);
  }
  throw new Error("TorBox is still preparing this title. Try again shortly.");
}

export async function requestLibrary(title: ActionTitle, target: RequestTarget) {
  try {
    const response = await fetch("/api/v1/acquisition/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(acquisitionBody(title, target)) });
    const payload = await response.json() as { id?: string; detail?: string };
    if (!response.ok || !payload.id) throw new Error(payload.detail || "The library request failed.");
    for (let attempt = 0; attempt < 80; attempt += 1) {
      await delay(3_000);
      const status = await fetch(`/api/v1/acquisition/requests/${payload.id}`, { cache: "no-store" });
      const next = await status.json() as { state?: string; detail?: string };
      if (!status.ok || next.state === "failed") throw new Error(next.detail || "The library import failed.");
      if (next.state === "stored") return `Saved ${scopeLabel(target)} to Novi library storage.`;
    }
    return "The request is still downloading. Novi will retain its server-side acquisition record.";
  } catch (error) { return `${error instanceof Error ? error.message : "The library request failed."} Check Indexers and Storage in Settings.`; }
}

export function contextFor(title: ActionTitle, target: RequestTarget): PlaybackContext { return { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, imdbId: title.imdbId ?? null, seasonNumber: target.seasonNumber ?? null, episodeNumber: target.episodeNumber ?? null, episodeTvdbId: target.episodeTvdbId ?? null, episodeName: target.episodeName ?? null, imageUrl: title.imageUrl ?? null }; }
function acquisitionBody(title: ActionTitle, target: RequestTarget) { const suffix = target.kind === "season" ? ` S${String(target.seasonNumber).padStart(2, "0")}` : target.kind === "episode" ? ` S${String(target.seasonNumber).padStart(2, "0")}E${String(target.episodeNumber).padStart(2, "0")}` : ""; return { tvdbId: title.tvdbId, mediaType: title.mediaType, title: title.name, year: title.year, imdbId: title.imdbId ?? null, scope: scopeLabel(target), query: `${title.name}${suffix}`, season: target.seasonNumber ?? null, episode: target.episodeNumber ?? null }; }
function scopeLabel(target: RequestTarget) { return target.kind === "season" ? `season ${target.seasonNumber}` : target.kind === "episode" ? `season ${target.seasonNumber}, episode ${target.episodeNumber}` : "title"; }
function delay(milliseconds: number) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }
