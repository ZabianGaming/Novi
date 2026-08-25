import { getLocalLibraryConfiguration } from "./config";

export interface LocalImportJob { id: string; state: "importing" | "probing" | "stored" | "failed" | "missing" | "deleted"; bytes?: number; total?: number | null; detail?: string; checksum?: string; probe?: { duration: number | null; format: string | null; streams: Array<{ index: number; codecName: string; codecType: string; profile: string | null; channels: number | null; channelLayout: string | null; width: number | null; height: number | null }> }; }
export class LocalLibraryError extends Error { constructor(message: string, readonly status = 502, readonly code = "local_library_unavailable") { super(message); this.name = "LocalLibraryError"; } }

export class LocalLibraryClient {
  private readonly configuration = getLocalLibraryConfiguration();
  /** Ask the worker to judge a base path; only the worker can see the filesystem. */
  async validateBase(base: string) { return this.json<{ base: string; absolute: boolean; exists: boolean; writable: boolean; allowed: boolean; detail: string }>("/v1/roots/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ base }) }); }
  /** Ask the worker which stored assets are still on disk under the current base. */
  async verifyAssets(ids: string[]) { return this.json<{ results: Array<{ id: string; exists: boolean; size: number | null }> }>("/v1/assets/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }); }
  async health() { return this.json<Record<string, unknown>>("/health", { method: "GET" }); }
  async import(input: { id: string; sourceUrl: URL; mediaType: "series" | "movie"; tvdbId: number; fileName: string; relativePath: string }) { return this.json<LocalImportJob>("/v1/import/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sourceUrl: input.sourceUrl.toString() }) }); }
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
  /** Release a compatible stream so its encoder stops the moment the viewer does. */
  async stopPlayback(assetId: string) { await this.release(`/v1/playback/${encodeURIComponent(assetId)}`); }
  async stopRemotePlayback(torrentId: number, fileId: number) { await this.release(`/v1/remote-playback/${torrentId}/${fileId}`); }
  private async release(path: string) {
    const response = await this.fetch(path, { method: "DELETE" });
    if (!response.ok && response.status !== 204 && response.status !== 404) throw new LocalLibraryError("The compatible stream could not be released.", response.status, "playback_stop_failed");
  }
  private async json<T>(path: string, init: RequestInit): Promise<T> { const response = await this.fetch(path, init); const payload = await response.json().catch(() => ({})) as Record<string, unknown>; if (!response.ok) throw new LocalLibraryError(typeof payload.detail === "string" ? payload.detail : "The local media worker is unavailable.", response.status); return payload as T; }
  private async fetch(path: string, init: RequestInit) {
    if (!this.configuration.configured) throw new LocalLibraryError("Local library storage is not configured.", 503, "local_library_not_configured");
    try { return await fetch(`${this.configuration.url}${path}`, { ...init, signal: AbortSignal.timeout(init.method === "POST" ? 30_000 : 15_000), headers: { authorization: `Bearer ${this.configuration.token}`, ...(init.headers || {}) }, redirect: "manual" }); }
    catch { throw new LocalLibraryError("The local media worker could not be reached."); }
  }
}
