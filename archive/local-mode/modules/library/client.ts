import { requireLocalCapability } from "../deployment/capabilities.ts";
import type { DownloadExport } from "../downloads/model";
import { getLocalLibraryConfiguration } from "./config.ts";

export interface LocalImportJob { id: string; state: "importing" | "probing" | "stored" | "failed" | "missing" | "deleted"; bytes?: number; total?: number | null; detail?: string; checksum?: string; probe?: { duration: number | null; size?: number | null; bitRate?: number | null; format: string | null; streams: Array<{ index: number; codecName: string; codecType: string; codecTag?: string | null; profile: string | null; level?: number | null; bitRate?: number | null; bitDepth?: number | null; sampleRate?: number | null; channels: number | null; channelLayout: string | null; width: number | null; height: number | null; pixelFormat?: string | null; frameRate?: number | null; colorTransfer?: string | null; dolbyVisionProfile?: number | null; dolbyVisionCompatibilityId?: number | null; language?: string | null; title?: string | null; default?: boolean; forced?: boolean; hearingImpaired?: boolean }>; chapters?: Array<{ id: number; start: number; end: number; title: string | null }> }; }
export interface LocalDiscoveryMatch { id: string; relativePath: string; fileName: string; size: number; modifiedAt: string; seasonNumber: number | null; episodeNumber: number | null; absoluteEpisode: number | null; contentType: string; probe: NonNullable<LocalImportJob["probe"]> }
export class LocalLibraryError extends Error { readonly status: number; readonly code: string; constructor(message: string, status = 502, code = "local_library_unavailable") { super(message); this.name = "LocalLibraryError"; this.status = status; this.code = code; } }

export class LocalLibraryClient {
  private readonly configuration = getLocalLibraryConfiguration();
  private readonly requestId:string;
  constructor(requestId?:string){this.requestId=requestId?.match(/^[A-Za-z0-9._:-]{8,128}$/)?.[0]||`request_${crypto.randomUUID().replaceAll("-","")}`;}
  async createDownload(owner: string, input: { handleId: string; fileName: string }) { return this.json<DownloadExport>(`/v1/downloads?owner=${encodeURIComponent(owner)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }); }
  async downloadStatus(owner: string, id: string) { return this.json<DownloadExport>(`/v1/downloads/${encodeURIComponent(id)}?owner=${encodeURIComponent(owner)}`, { method: "GET" }); }
  async downloadFile(owner: string, id: string, range: string | null, head = false, signal?: AbortSignal) {
    requireLocalCapability();
    if (!this.configuration.configured) throw new LocalLibraryError("Media worker unavailable.", 503);
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      // Time out connection setup, not an entire multi-gigabyte response body.
      return await fetch(`${this.configuration.url}/v1/downloads/${encodeURIComponent(id)}/file?owner=${encodeURIComponent(owner)}`, { method: head ? "HEAD" : "GET", redirect: "manual", signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal, headers: { authorization: `Bearer ${this.configuration.token}`, "x-novi-request-id": this.requestId, ...(range ? { range } : {}) } });
    } finally { clearTimeout(timeout); }
  }
  async removeDownload(owner: string, id: string) { await this.downloadStatus(owner, id); return this.release(`/v1/downloads/${encodeURIComponent(id)}?owner=${encodeURIComponent(owner)}`); }
  /** Ask the worker to judge a base path; only the worker can see the filesystem. */
  async validateBase(base: string) { return this.json<{ base: string; absolute: boolean; exists: boolean; writable: boolean; allowed: boolean; detail: string }>("/v1/roots/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ base }) }); }
  /** Persist the complete validated root map in the worker for restart-safe asset resolution. */
  async configureRoots(roots: Record<"movie" | "series" | "audiobook", string>) { return this.json<{ roots: typeof roots }>("/v1/roots/configure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roots }) }); }
  /** Keep temporary downloads on an admin-selected local volume. */
  async configureStaging(path: string) { return this.json<{ path: string }>("/v1/staging/configure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) }); }
  /** Ask the worker which stored assets are still on disk under the current base. */
  async verifyAssets(ids: string[]) { return this.json<{ results: Array<{ id: string; exists: boolean; size: number | null }> }>("/v1/assets/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }); }
  /** Find and adopt compatible files that predate Novi's database. */
  async discover(input: { tvdbId: number; mediaType: "movie" | "series"; title: string; year?: string | null; season?: number | null; episode?: number | null; absoluteEpisode?: number | null; base?: string; cachedOnly?: boolean }) {
    const { tvdbId, mediaType, title, year, season, episode, absoluteEpisode, base, cachedOnly } = input;
    return this.json<{ matches: LocalDiscoveryMatch[] }>("/v1/library/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId, mediaType, title, year, season, episode, absoluteEpisode, base, ...(cachedOnly ? { cachedOnly: true } : {}) }) });
  }
  async health() { return this.json<Record<string, unknown>>("/health", { method: "GET" }); }
  async openSource(input: { provider: "local" | "torbox" | "r2"; providerKey: string; sourceId: string; sessionId: string; supportsRange: boolean; input?: string; expiresAt?: string | null }) { return this.json<{ handleId: string; sourceId: string; expiresAt: string | null; supportsRange: boolean }>("/internal/v2/sources/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }); }
  async probeSource(handleId: string) { return this.json<NonNullable<LocalImportJob["probe"]>>("/internal/v2/probes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handleId }) }); }
  async subscribeTranscode(input: { handleId: string; signature: string; sessionId: string; weight: number; plan: Record<string, unknown> }) { return this.json<{ id: string; signature: string; state: string }>("/internal/v2/transcodes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }); }
  async transcodeStatus(signature: string) { return this.json<{ id: string; signature: string; state: string; diagnostic: string | null }>(`/internal/v2/transcodes/${encodeURIComponent(signature)}`, { method: "GET" }); }
  async transcodeArtifact(signature: string, fileName: string, waitMs=0) { const path=`/internal/v2/transcodes/${encodeURIComponent(signature)}/artifacts/${fileName.split("/").map(encodeURIComponent).join("/")}`;const deadline=Date.now()+Math.max(0,Math.min(waitMs,30_000));let response=await this.fetch(path,{method:"GET"});while(response.status===425&&Date.now()<deadline){await delay(250);response=await this.fetch(path,{method:"GET"})}return response; }
  async releaseTranscode(signature: string, sessionId: string) { await this.release(`/internal/v2/transcodes/${encodeURIComponent(signature)}/subscriptions/${encodeURIComponent(sessionId)}`); }
  async releaseSource(handleId: string, sessionId: string) { await this.release(`/internal/v2/sources/${encodeURIComponent(handleId)}?sessionId=${encodeURIComponent(sessionId)}`); }
  async import(input: { id: string; sourceUrl: URL; mediaType: "series" | "movie" | "audiobook"; tvdbId?: number; catalogId?: string; fileName: string; relativePath: string; base?: string }) { return this.json<LocalImportJob>("/v1/import/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sourceUrl: input.sourceUrl.toString() }) }); }
  async importStatus(id: string) { return this.json<LocalImportJob>(`/v1/import/jobs/${encodeURIComponent(id)}`, { method: "GET" }); }
  async asset(assetId: string, range: string | null) {
    const response = await this.fetch(`/v1/assets/${encodeURIComponent(assetId)}`, { method: "GET", headers: range ? { range } : {} });
    if (!response.ok && response.status !== 206) throw new LocalLibraryError("The local media asset is unavailable.", response.status, "local_asset_unavailable");
    return response;
  }
  /** Remove a stored file from the server filesystem. A missing file is already the goal. */
  async deleteAsset(assetId: string) {
    const response = await this.fetch(`/v1/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" });
    if (!response.ok && response.status !== 204 && response.status !== 404) throw new LocalLibraryError("The stored asset could not be removed.", response.status, "asset_delete_failed");
  }
  async playback(assetId: string, fileName: string) {
    const response = await this.fetch(`/v1/playback/${encodeURIComponent(assetId)}/hls/${encodeURIComponent(fileName)}`, { method: "GET" });
    if (!response.ok) { const payload = await response.json().catch(() => ({})) as { detail?: string }; throw new LocalLibraryError(payload.detail || "The compatible local stream is unavailable.", response.status, response.status === 503 ? "playback_preparing" : "local_playback_unavailable"); }
    return response;
  }
  async prepareRemotePlayback(input: { torrentId: number; fileId: number; sourceUrl: URL }) {
    return this.json<{ state: string; detail?: string }>("/v1/remote-playback/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sourceUrl: input.sourceUrl.toString() }) });
  }
  async remotePlayback(torrentId: number, fileId: number, fileName: string) {
    const response = await this.fetch(`/v1/remote-playback/${torrentId}/${fileId}/hls/${encodeURIComponent(fileName)}`, { method: "GET" });
    if (!response.ok) { const payload = await response.json().catch(() => ({})) as { detail?: string }; throw new LocalLibraryError(payload.detail || "The compatible TorBox stream is unavailable.", response.status, response.status === 503 || response.status === 404 ? "playback_preparing" : "remote_playback_unavailable"); }
    return response;
  }
  async localEnglishSubtitle(assetId: string) {
    const response = await this.fetch(`/v1/assets/${encodeURIComponent(assetId)}/subtitles/english`, { method: "GET" });
    if (response.status === 404) return null;
    if (!response.ok) throw new LocalLibraryError("The embedded local subtitle could not be extracted.", response.status, "embedded_subtitle_unavailable");
    return response.text();
  }
  async remoteEnglishSubtitle(input: { torrentId: number; fileId: number; sourceUrl: URL }) {
    const response = await this.fetch("/v1/remote-subtitles/english", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sourceUrl: input.sourceUrl.toString() }) });
    if (response.status === 404) return null;
    if (!response.ok) throw new LocalLibraryError("The embedded TorBox subtitle could not be extracted.", response.status, "embedded_subtitle_unavailable");
    return response.text();
  }
  /** Release a compatible stream so its encoder stops the moment the viewer does. */
  async stopPlayback(assetId: string) { await this.release(`/v1/playback/${encodeURIComponent(assetId)}`); }
  async stopRemotePlayback(torrentId: number, fileId: number) { await this.release(`/v1/remote-playback/${torrentId}/${fileId}`); }
  private async release(path: string) {
    const response = await this.fetch(path, { method: "DELETE" });
    if (!response.ok && response.status !== 204 && response.status !== 404) throw new LocalLibraryError("The compatible stream could not be released.", response.status, "playback_stop_failed");
  }
  private async json<T>(path: string, init: RequestInit): Promise<T> { const response = await this.fetch(path, init); const payload = await response.json().catch(() => ({})) as Record<string, unknown>; if (!response.ok) { const detail = typeof payload.detail === "string" ? payload.detail : typeof payload.error === "string" ? `The media worker rejected the request (${payload.error.replace(/_/g, " ")}).` : "The local media worker returned an unreadable error."; throw new LocalLibraryError(detail, response.status, typeof payload.error === "string" ? payload.error : "local_library_unavailable"); } return payload as T; }
  private async fetch(path: string, init: RequestInit) {
    requireLocalCapability();
    if (!this.configuration.configured) throw new LocalLibraryError("Local library storage is not configured.", 503, "local_library_not_configured");
    try { return await fetch(`${this.configuration.url}${path}`, { ...init, signal: AbortSignal.timeout(init.method === "POST" ? 30_000 : 15_000), headers: { authorization: `Bearer ${this.configuration.token}`, "x-novi-request-id": this.requestId, ...(init.headers || {}) }, redirect: "manual" }); }
    catch { throw new LocalLibraryError("The local media worker could not be reached."); }
  }
}
function delay(milliseconds:number){return new Promise((resolve)=>setTimeout(resolve,milliseconds))}
