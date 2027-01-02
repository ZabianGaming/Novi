import { englishAudio } from "./stream-audio.ts";
import { verifyProviderHlsOutput, ProviderOutputError } from "./provider-output.ts";
import { isPrivateDestinationHost } from "../network/private-host.ts";
import { canonicalYoutubeUrl } from "../network/youtube.ts";
import { getTorBoxConfiguration } from "./config.ts";
import { reportFailure } from "../observability/report-failure.ts";

const TORBOX_API_ROOT = "https://api.torbox.app/v1/api";
const MAX_JSON_BYTES = 1_000_000;
const MAX_TORRENT_METADATA_BYTES = 8 * 1024 * 1024;
const MAX_ACCOUNT_METADATA_BYTES = 32 * 1024 * 1024;
const streamingPlans = new Map<string, { available: boolean; expiresAt: number }>();
/**
 * The account listing is several MB for a large account (4.3 MB for 353 torrents
 * on 2026-11-25) and parsing it costs more CPU than Workers Free allows per
 * request. On hosted Workers, playback lookups may share one recent listing per
 * isolate; writes through this client discard it. A local server has no such
 * limits and always reads fresh. Keyed by fetcher so injected test fetchers
 * never share entries.
 */
export const ACCOUNT_LISTING_REUSE_MS = 20_000;
/** Above this the listing risks Workers Free's per-request CPU and memory limits. */
export const LARGE_ACCOUNT_LISTING_BYTES = 2 * 1024 * 1024;
let largeListingReportedAt = 0;
const accountListings = new WeakMap<typeof fetch, Map<string, { startedAt: number; downloads: Promise<TorBoxDownload[]> }>>();
interface TorBoxResponse { success?: boolean; error?: string | null; detail?: string; data?: unknown; }

interface TorBoxFileRecord { id?: number | string; name?: string; short_name?: string; size?: number; mimetype?: string; infected?: boolean; }
interface TorBoxTorrentRecord { created_at?: string; airlocked?: boolean; id?: number | string; name?: string; hash?: string; size?: number; download_state?: string; progress?: number; download_finished?: boolean; download_present?: boolean; cached?: boolean; eta?: number; files?: TorBoxFileRecord[]; }

export interface TorBoxJob { state: "submitted"; jobId: string | null; detail: string; }
export interface TorBoxFile { id: number; name: string; size: number | null; mediaType: string | null; streamable: boolean; }
interface TorBoxWebRecord extends TorBoxTorrentRecord { created_at?: string; original_url?: string; }

export type TorBoxSourceKind = "torrent" | "web";
/** "english" picks the English track when the file starts in another language; a number repeats an earlier pick. */
export type TorBoxStreamAudio = "english" | number;
export interface TorBoxDownload { kind?: TorBoxSourceKind; createdAt?: string | null; sourceUrl?: string | null; airlocked?: boolean; id: number; name: string; hash: string | null; state: string; progress: number; size: number | null; ready: boolean; cached: boolean; files: TorBoxFile[]; }

export class TorBoxClientError extends Error {
  readonly status:number;readonly code:string;readonly retryAfter?:number;
  constructor(message: string, status: number, code: string, retryAfter?: number) {
    super(message);
    this.name = "TorBoxClientError";
    this.status=status;this.code=code;this.retryAfter=retryAfter;
  }
}

export class TorBoxClient {
  private readonly configuration = getTorBoxConfiguration();
  private readonly fetcher:typeof fetch;
  constructor(fetcher: typeof fetch = defaultTorBoxFetch()) {this.fetcher=fetcher;}

  async health(): Promise<{ state: "connected" }> {
    await this.account();
    return { state: "connected" };
  }

  /** Pro is plan 2 in TorBox's account API. Cache only a short-lived capability. */
  async supportsWebStreaming(): Promise<boolean> {
    const key = this.configuration.apiKey;
    if (!key) return false;
    const cached = streamingPlans.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.available;
    const data = await this.account() as { plan?: number; premium_expires_at?: string } | undefined;
    const available = data?.plan === 2 && Boolean(data.premium_expires_at && Date.parse(data.premium_expires_at) > Date.now());
    if (streamingPlans.size >= 16) streamingPlans.delete(streamingPlans.keys().next().value!);
    streamingPlans.set(key, { available, expiresAt: Date.now() + 60_000 });
    return available;
  }

  /** Media stays on TorBox's CDN; never return the rest of its credential-bearing response. */
  async getProviderStreamSource(torrentId: number, fileId: number, verifyOutput = false, kind: TorBoxSourceKind = "torrent", audio?: TorBoxStreamAudio) {
    const { download, file } = await this.readyFile(torrentId, fileId, kind);
    // TorBox converts torrents and web downloads alike; web downloads are type "webdownload".
    const params = new URLSearchParams({ id: String(torrentId), file_id: String(fileId), type: kind === "web" ? "webdownload" : "torrent", scrobbling_enabled: "false" });
    const createStream = async (audioIndex?: number) => {
      if (audioIndex !== undefined) params.set("chosen_audio_index", String(audioIndex));
      const payload = await this.call(`stream/createstream?${params}`, { method: "GET" });
      const data = payload.data as { id?: unknown; file_id?: unknown; hls_url?: unknown; metadata?: { audios?: unknown } } | undefined;
      if (data?.id !== torrentId || data.file_id !== fileId) throw new TorBoxClientError("TorBox returned a playlist for an unexpected file.", 502, "torbox_stream_file_mismatch");
      return { payload, data };
    };
    let audioIndex = typeof audio === "number" ? audio : undefined;
    let { payload, data } = await createStream(audioIndex);
    // TorBox names the tracks only once a stream exists, so a different track needs a second request.
    const english = audio === "english" ? englishAudio(data.metadata?.audios) : null;
    if (english && english.index !== null) {
      audioIndex = english.index;
      ({ payload, data } = await createStream(audioIndex));
    }
    let url: URL;
    try { url = new URL(typeof data?.hls_url === "string" ? data.hls_url : ""); }
    catch { throw new TorBoxClientError("TorBox did not return a compatible playback playlist.", 502, "torbox_invalid_stream_link"); }
    if (!isProviderCdnHost(url.hostname) || url.protocol !== "https:" || url.username || url.password || url.port || isPrivateDestinationHost(url.hostname) || !/\.m3u8$/i.test(url.pathname)) throw new TorBoxClientError("TorBox returned an unsafe stream destination.", 502, "torbox_stream_policy_blocked");
    this.assertConfigurationUnchanged();
    assertBrowserSafeTorBoxUrl(url);
    let providerOutput: { videoCodec: "h264"; audioCodec: "aac"; inputVideoCodec: string | null; width: number; height: number } | undefined;
    if (verifyOutput) {
      const metadata = (payload.data as { metadata?: { video?: { codec?: unknown; width?: unknown; height?: unknown; pixel_format?: unknown } } }).metadata?.video;
      if (typeof metadata?.width !== "number" || typeof metadata.height !== "number" || !Number.isFinite(metadata.width) || !Number.isFinite(metadata.height) || metadata.width <= 0 || metadata.height <= 0 || metadata.width > 1920 || metadata.height > 1080 || metadata.pixel_format !== "yuv420p") throw new TorBoxClientError("This file exceeds the verified provider conversion profile.", 409, "torbox_output_unsupported");
      try { providerOutput = { ...await verifyProviderHlsOutput(url, this.fetcher), inputVideoCodec: typeof metadata.codec === "string" ? metadata.codec : null, width: metadata.width, height: metadata.height }; }
      catch (error) { if (error instanceof ProviderOutputError) throw new TorBoxClientError(error.message, error.status, error.code, error.retryAfter); throw new TorBoxClientError("TorBox output verification is temporarily unavailable.", 503, "torbox_output_unavailable"); }
    }
    return { url, mediaType: "application/vnd.apple.mpegurl", size: null, releaseName: download.name, fileName: file.name, ...(providerOutput ? { providerOutput } : {}), ...(audioIndex !== undefined ? { audioIndex } : {}), ...(english?.missing ? { englishAudioMissing: true } : {}) };
  }

  /** The audio tracks TorBox reads from one file. It lists them only when a stream is created. */
  async audioTracks(torrentId: number, fileId: number): Promise<Array<{ language?: unknown; title?: unknown; default?: unknown }>> {
    const params = new URLSearchParams({ id: String(torrentId), file_id: String(fileId), type: "torrent", scrobbling_enabled: "false" });
    const payload = await this.call(`stream/createstream?${params}`, { method: "GET" });
    const data = payload.data as { id?: unknown; file_id?: unknown; metadata?: { audios?: unknown } } | undefined;
    if (data?.id !== torrentId || data.file_id !== fileId) throw new TorBoxClientError("TorBox returned details for an unexpected file.", 502, "torbox_stream_file_mismatch");
    const tracks = data.metadata?.audios;
    if (!Array.isArray(tracks) || !tracks.length) throw new TorBoxClientError("TorBox could not read this file's audio.", 502, "torbox_audio_unavailable");
    return tracks.filter(track => track && typeof track === "object");
  }

  async createTorrent(magnet: string, cachedOnly: boolean, signal?: AbortSignal): Promise<TorBoxJob> {
    if (!isMagnet(magnet)) throw new TorBoxClientError("Enter a valid BitTorrent magnet URI.", 400, "invalid_magnet");
    const body = new FormData();
    body.set("magnet", magnet);
    return this.submitTorrent(body, cachedOnly, signal);
  }

  async createTorrentFile(file: Uint8Array, filename: string, cachedOnly: boolean): Promise<TorBoxJob> {
    if (!file.length || file.length > 10_000_000 || file[0] !== 100) throw new TorBoxClientError("The indexer returned an invalid torrent file.", 400, "invalid_torrent_file");
    const body = new FormData();
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    body.set("file", new Blob([bytes], { type: "application/x-bittorrent" }), filename);
    return this.submitTorrent(body, cachedOnly);
  }

  private async submitTorrent(body: FormData, cachedOnly: boolean, signal?: AbortSignal): Promise<TorBoxJob> {
    body.set("add_only_if_cached", String(cachedOnly));
    body.set("seed", "3");
    body.set("allow_zip", "false");
    this.forgetAccountListing();
    const payload = await this.call("torrents/createtorrent", { method: "POST", body, signal }).finally(() => this.forgetAccountListing());
    const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data as Record<string, unknown> : {};
    const rawId = data.torrent_id ?? data.id;
    return {
      state: "submitted",
      jobId: typeof rawId === "string" || typeof rawId === "number" ? String(rawId) : null,
      detail: payload.detail || "TorBox accepted the download.",
    };
  }

  /**
   * `maxAgeMs` lets read-only playback lookups reuse a listing started at most that
   * long ago (capped at ACCOUNT_LISTING_REUSE_MS), including one still in flight.
   * Callers that verify a change they just made must omit it.
   */
  async listDownloads(options: { maxAgeMs?: number } = {}): Promise<TorBoxDownload[]> {
    const key = this.configuration.apiKey;
    if (!key) return this.listAccount("torrents", normalizeDownload);
    let listings = accountListings.get(this.fetcher);
    if (!listings) { listings = new Map(); accountListings.set(this.fetcher, listings); }
    const maxAge = Math.min(Math.max(0, options.maxAgeMs ?? 0), ACCOUNT_LISTING_REUSE_MS);
    const existing = listings.get(key);
    if (existing && maxAge > 0 && Date.now() - existing.startedAt <= maxAge) return [...await existing.downloads];
    const entry = { startedAt: Date.now(), downloads: this.listAccount("torrents", normalizeDownload) };
    listings.delete(key); listings.set(key, entry);
    while (listings.size > 4) listings.delete(listings.keys().next().value!);
    entry.downloads.catch(() => { if (listings.get(key) === entry) listings.delete(key); });
    return [...await entry.downloads];
  }

  /** Discard a shared listing after this account changes. */
  private forgetAccountListing() {
    const key = this.configuration.apiKey;
    if (key) accountListings.get(this.fetcher)?.delete(key);
  }

  /** Submit a single YouTube video. A missing ID requires reconciliation before resubmitting. */
  async createWebDownload(link: string, signal?: AbortSignal): Promise<{ webId: number | null }> {
    const canonical = canonicalYoutubeUrl(link);
    if (!canonical) throw new TorBoxClientError("Enter a link to a single YouTube video.", 400, "invalid_youtube_url");
    const { data } = await this.call("webdl/createwebdownload", {
      method: "POST", body: new URLSearchParams({ link: canonical }), signal,
    }, MAX_JSON_BYTES, 45_000);
    const result = data as { webdownload_id?: number | string } | null | undefined;
    return { webId: integerId(result?.webdownload_id, false) };
  }

  /** An unidentifiable or incomplete queue cannot prove that a retry is safe. */
  async webDownloadMayBeQueued(videoId: string): Promise<boolean> {
    const limit = 100;
    const { data } = await this.call(`queued/getqueued?type=webdl&limit=${limit}&offset=0&bypass_cache=true&_novi=${Date.now()}`, { method: "GET" });
    if (!Array.isArray(data) || data.length >= limit) return true;
    return data.some((row: { original_url?: string; link?: string; url?: string } | null) => {
      const link = row?.original_url ?? row?.link ?? row?.url;
      if (typeof link !== "string") return true;
      try {
        const url = new URL(link);
        if (url.protocol !== "https:") return true;
        return canonicalYoutubeUrl(link) === `https://www.youtube.com/watch?v=${videoId}`;
      } catch { return true; }
    });
  }

  /** Web downloads (pasted links) are a separate TorBox list from torrents. */
  async listWebDownloads(): Promise<TorBoxDownload[]> {
    return this.listAccount("webdl", normalizeWebDownload);
  }

  async getWebDownload(webId: number): Promise<TorBoxDownload | null> {
    if (!Number.isSafeInteger(webId) || webId < 1) return null;
    try {
      const payload = await this.call(`webdl/mylist?id=${webId}&bypass_cache=true`, { method: "GET" }, MAX_TORRENT_METADATA_BYTES);
      const records = (Array.isArray(payload.data) ? payload.data : payload.data ? [payload.data] : []) as TorBoxWebRecord[];
      return records.flatMap(normalizeWebDownload).find((download) => download.id === webId) ?? null;
    }
    catch (error) { if (error instanceof TorBoxClientError && error.status === 404) return null; throw error; }
  }

  /** Runtime in seconds; TorBox reports it only in stream metadata ("1:20:31.538503"). */
  async getWebVideoDuration(webId: number, fileId: number): Promise<number | null> {
    return this.getVideoDuration(webId, fileId, "web");
  }

  async getVideoDuration(id: number, fileId: number, kind: TorBoxSourceKind = "torrent", signal?: AbortSignal): Promise<number | null> {
    const params = new URLSearchParams({ id: String(id), file_id: String(fileId), type: kind === "web" ? "webdownload" : "torrent", scrobbling_enabled: "false" });
    const payload = await this.call(`stream/createstream?${params}`, { method: "GET", signal });
    const data = payload.data as { id?: unknown; file_id?: unknown; metadata?: { video?: { duration?: unknown } } } | undefined;
    if (data?.id !== id || data.file_id !== fileId) return null;
    return parseStreamDuration(data.metadata?.video?.duration);
  }

  private async listAccount<T>(list: "torrents" | "webdl", normalize: (record: T) => TorBoxDownload[]): Promise<TorBoxDownload[]> {
    const downloads: TorBoxDownload[] = [];
    let offset = 0, pageSize = 1000, receivedBytes = 0;
    for (let requests = 0; offset < 20_000 && requests < 200; requests++) {
      let payload: TorBoxResponse & { responseBytes: number };
      try {
        payload = await this.call(`${list}/mylist?limit=${pageSize}&offset=${offset}&bypass_cache=true&_novi=${Date.now()}`, { method: "GET" }, MAX_TORRENT_METADATA_BYTES);
      } catch (error) {
        if (!(error instanceof TorBoxClientError) || error.code !== "torbox_response_too_large" || pageSize === 1) throw error;
        pageSize = Math.max(1, Math.floor(pageSize / 2));
        continue; // Retry the same offset; never skip an oversized page.
      }
      receivedBytes += payload.responseBytes;
      if (receivedBytes > MAX_ACCOUNT_METADATA_BYTES) break;
      const records = Array.isArray(payload.data) ? payload.data as T[] : payload.data ? [payload.data as T] : [];
      if (records.length > pageSize) throw new TorBoxClientError("TorBox did not honor the requested account page size.", 502, "torbox_listing_incomplete");
      downloads.push(...records.flatMap(normalize));
      if (records.length < pageSize) {
        if (list === "torrents" && receivedBytes > LARGE_ACCOUNT_LISTING_BYTES && Date.now() - largeListingReportedAt > 60 * 60_000) {
          largeListingReportedAt = Date.now();
          await reportFailure({ code: "torbox.account_large", category: "torbox", severity: "warning",
            message: "The TorBox torrent list is large enough to slow or fail playback on hosted Novi.",
            detail: { megabytes: Math.round(receivedBytes / 104857.6) / 10, torrents: downloads.length } });
        }
        return downloads;
      }
      offset += records.length;
    }
    throw new TorBoxClientError("The TorBox account listing is too large to verify completely.", 502, "torbox_listing_incomplete");
  }

  async queuedTorrentHashes(): Promise<Set<string>> {
    const hashes = new Set<string>();
    const limit = 1000;
    for (let offset = 0; offset < 20_000; offset += limit) {
      const { data } = await this.call("queued/getqueued?type=torrent&bypass_cache=true&limit=" + limit + "&offset=" + offset, { method: "GET" });
      if (!Array.isArray(data) || data.length > limit) break;
      for (const item of data) {
        if (typeof item?.hash !== "string" || !/^[a-f0-9]{40}$/i.test(item.hash)) {
          throw new TorBoxClientError("TorBox returned a queued torrent without a valid hash.", 502, "torbox_listing_incomplete");
        }
        hashes.add(item.hash.toLowerCase());
      }
      if (data.length < limit) return hashes;
    }
    throw new TorBoxClientError("TorBox's torrent queue could not be verified completely.", 502, "torbox_listing_incomplete");
  }

  /** Provider enforces shared AirLock quota atomically, including web/Usenet saves. */
  async setAirlocked(torrentId: number, airlocked: boolean): Promise<TorBoxDownload & { airlockPending?: boolean }> {
    return this.updateAirLock(torrentId, airlocked, "torrent");
  }

  async setWebAirlocked(webId: number, airlocked: boolean): Promise<TorBoxDownload & { airlockPending?: boolean }> {
    return this.updateAirLock(webId, airlocked, "web");
  }

  private async updateAirLock(id: number, airlocked: boolean, kind: TorBoxSourceKind): Promise<TorBoxDownload & { airlockPending?: boolean }> {
    if (!Number.isSafeInteger(id) || id < 1 || typeof airlocked !== "boolean") throw new TorBoxClientError("Invalid AirLock request.", 400, "invalid_airlock");
    // Single-ID metadata can retain stale airlocked values even with bypass_cache.
    const web = kind === "web";
    const label = web ? "web download" : "torrent";
    const list = () => web ? this.listWebDownloads() : this.listDownloads();
    const listed = (await list()).find(item => item.id === id);
    // A new web download may be ready by ID before the account list includes it.
    const download = listed ?? (web ? await this.getWebDownload(id) : null);
    if (!download || !download.ready) throw new TorBoxClientError(`The ${label} must finish preparing before saving to AirLock.`, 409, "airlock_not_ready");
    if (download.airlocked === airlocked) return listed ?? { ...download, airlockPending: true };
    if (airlocked) {
      const { capacity, used } = await this.airlockUsage();
      if (capacity === null || used === null || capacity <= 0) throw new TorBoxClientError("This TorBox account has no available AirLock allowance.", 409, "airlock_unavailable");
      if (download.size === null || download.size > capacity - used) throw new TorBoxClientError(`The full ${label} size is unknown or exceeds this account's AirLock allowance.`, 409, "airlock_too_large");
    }
    if (!web) this.forgetAccountListing();
    const body = web ? { webdl_id: id, airlocked } : { torrent_id: id, airlocked };
    await this.call(web ? "webdl/editwebdownload" : "torrents/edittorrent", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const verified = (await list()).find(item => item.id === id);
    // Provider metadata/usage caches can disagree after a successful edit. Keep
    // acceptance distinct from confirmation; the browser polls until it settles.
    return { ...(verified ?? download), airlockPending: verified?.airlocked !== airlocked };
  }

  /** Permanently removes one torrent from the TorBox account. */
  async deleteTorrent(torrentId: number): Promise<void> {
    if (!Number.isSafeInteger(torrentId) || torrentId < 1) throw new TorBoxClientError("Invalid torrent.", 400, "invalid_torrent");
    this.forgetAccountListing();
    try { await this.call("torrents/controltorrent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ torrent_id: torrentId, operation: "delete" }) }); }
    finally { this.forgetAccountListing(); }
  }

  async airlockUsage(): Promise<{ capacity: number | null; used: number | null }> {
    const payload = await this.call("user/stats?general=true&bandwidth=false", { method: "GET" });
    const data = payload.data as { general?: { airlock_storage_limit?: unknown; airlocked_downloads?: unknown } } | null;
    const bytes = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    return { capacity: bytes(data?.general?.airlock_storage_limit), used: bytes(data?.general?.airlocked_downloads) };
  }

  /** Check provider cache without adding anything to the account. */
  async cachedHashes(hashes: string[]): Promise<Set<string>> {
    return new Set((await this.cachedFiles(hashes, false)).keys());
  }

  async cachedFiles(hashes: string[], listFiles = true, timeoutMs?: number): Promise<Map<string, Array<Pick<TorBoxFile, "name" | "size" | "mediaType">>>> {
    const unique = [...new Set(hashes.map((hash) => hash.toLowerCase()))].filter((hash) => /^[a-f0-9]{40}$/.test(hash));
    const cached = new Map<string, Array<Pick<TorBoxFile, "name" | "size" | "mediaType">>>();
    const batchSize = listFiles ? 10 : 100;
    for (let offset = 0; offset < unique.length; offset += batchSize) {
      const batch = unique.slice(offset, offset + batchSize);
      const query = new URLSearchParams({ hash: batch.join(","), format: "object", list_files: String(listFiles) });
      const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
      const payload = await this.call(`torrents/checkcached?${query}`, { method: "GET", signal }, listFiles ? MAX_TORRENT_METADATA_BYTES : MAX_JSON_BYTES);
      if (!payload.data || typeof payload.data !== "object" || Array.isArray(payload.data)) throw new TorBoxClientError("TorBox returned an invalid cache response.", 502, "torbox_invalid_cache_response");
      for (const [hash, entry] of Object.entries(payload.data)) {
        if (!entry || typeof entry !== "object" || !batch.includes(hash.toLowerCase())) continue;
        const files = (entry as TorBoxTorrentRecord).files;
        cached.set(hash.toLowerCase(), listFiles && Array.isArray(files)
          ? files.flatMap(file => file && typeof file.name === "string" && !file.infected ? [{
            name: file.name, size: typeof file.size === "number" && file.size > 0 ? file.size : null,
            mediaType: typeof file.mimetype === "string" ? file.mimetype : null,
          }] : [])
          : []);
      }
    }
    return cached;
  }

  async getDownload(torrentId: number, timeoutMs?: number): Promise<TorBoxDownload | null> {
    if (!Number.isSafeInteger(torrentId) || torrentId < 1) return null;
    try {
      const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
      const payload = await this.call(`torrents/mylist?id=${torrentId}&bypass_cache=true`, { method: "GET", signal }, MAX_TORRENT_METADATA_BYTES);
      const records = (Array.isArray(payload.data) ? payload.data : payload.data ? [payload.data] : []) as TorBoxTorrentRecord[];
      return records.flatMap(normalizeDownload).find((download) => download.id === torrentId) ?? null;
    }
    catch(error){if(error instanceof TorBoxClientError&&error.status===404)return null;throw error;}
  }

  async getStreamSource(torrentId: number, fileId: number, kind: TorBoxSourceKind = "torrent"): Promise<{ url: URL; mediaType: string | null; size: number | null; releaseName: string | null; fileName: string | null }> {
    let file: TorBoxFile | undefined;
    let releaseName: string | null = null;
    if (kind === "web") {
      const ready = await this.readyFile(torrentId, fileId, "web");
      return { url: await this.requestDownloadSource(torrentId, fileId, "web"), mediaType: ready.file.mediaType, size: ready.file.size, releaseName: ready.download.name, fileName: ready.file.name };
    }
    try {
      const ready = await this.readyFile(torrentId, fileId);
      releaseName = ready.download.name;
      file = ready.file;
    } catch (error) {
      // TorBox can transiently fail its metadata lookup for a cached torrent while
      // requestdl already has the file available. Let requestdl be authoritative
      // only for that upstream server failure; preserve validation failures.
      if (!(error instanceof TorBoxClientError) || error.code !== "torbox_request_failed" || error.status < 500) throw error;
    }

    return { url: await this.requestDownloadSource(torrentId, fileId), mediaType: file?.mediaType ?? null, size: file?.size ?? null, releaseName, fileName: file?.name ?? null };
  }

  async getEnglishSubtitleSource(torrentId: number, mediaFileId: number): Promise<{ url: URL; format: "srt" | "vtt"; name: string } | null> {
    const normalized = await this.getDownload(torrentId);
    const media = normalized?.files.find((file) => file.id === mediaFileId);
    if (!normalized || !media || !normalized.ready) return null;
    const candidates = normalized.files.filter((file) => /\.(srt|vtt)$/i.test(file.name)).sort((left, right) => subtitleScore(right.name, media.name) - subtitleScore(left.name, media.name));
    const subtitle = candidates[0];
    if (!subtitle) return null;
    return { url: await this.requestDownloadSource(torrentId, subtitle.id), format: subtitle.name.toLowerCase().endsWith(".vtt") ? "vtt" : "srt", name: subtitle.name };
  }

  private async requestDownloadSource(torrentId: number, fileId: number, kind: TorBoxSourceKind = "torrent"): Promise<URL> {
    const apiKey = this.configuration.apiKey!;
    const params = new URLSearchParams({ token: apiKey, [kind === "web" ? "web_id" : "torrent_id"]: String(torrentId), file_id: String(fileId), redirect: "false" });
    const response = await this.fetcher(`${TORBOX_API_ROOT}/${kind === "web" ? "webdl" : "torrents"}/requestdl?${params}`, { signal: AbortSignal.timeout(15_000), redirect: "manual", headers: { accept: "application/json" } });
    if (response.status >= 300 && response.status < 400) throw new TorBoxClientError("TorBox returned an unexpected redirect.", 502, "torbox_stream_redirect_blocked");
    const temporarilyUnavailable = () => new TorBoxClientError("TorBox is temporarily unable to create a playback link for this file. Please try again shortly.", 503, "torbox_stream_temporarily_unavailable", linkRetryAfter(response.headers.get("retry-after")));
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel();
      await reportFailure({ code: response.status === 429 ? "torbox.rate_limited" : "torbox.link_unavailable", category: "torbox", severity: "warning",
        message: response.status === 429 ? "TorBox rate-limited a playback link request." : "TorBox could not create a playback link.", subject: `${kind}:${torrentId}`, detail: { status: response.status } });
      throw temporarilyUnavailable();
    }
    const { text } = await boundedResponseText(response, MAX_JSON_BYTES);
    let download: TorBoxResponse;
    try { download = JSON.parse(text) as TorBoxResponse; } catch { throw new TorBoxClientError("TorBox returned an invalid stream response.", 502, "torbox_invalid_stream_response"); }
    if (download.success === false && download.error === "DATABASE_ERROR") throw temporarilyUnavailable();
    if (!response.ok || download.success === false || typeof download.data !== "string") throw new TorBoxClientError("TorBox could not create a stream link.", 502, "torbox_stream_link_failed");
    let url: URL;
    try { url = new URL(download.data); } catch { throw new TorBoxClientError("TorBox returned an invalid stream link.", 502, "torbox_invalid_stream_link"); }
    if (url.protocol !== "https:" || url.username || url.password || isPrivateDestinationHost(url.hostname)) throw new TorBoxClientError("TorBox returned an unsafe stream destination.", 502, "torbox_stream_policy_blocked");
    // This source remains server-only unless the browser issuance boundary
    // separately verifies that it does not disclose the account credential.
    if (url.hostname === "api.torbox.app") throw new TorBoxClientError("TorBox returned an unsafe stream destination.", 502, "torbox_stream_policy_blocked");
    this.assertConfigurationUnchanged();
    return url;
  }

  /** The download and file must exist, be finished and be playable media. */
  private async readyFile(torrentId: number, fileId: number, kind: TorBoxSourceKind = "torrent"): Promise<{ download: TorBoxDownload; file: TorBoxFile }> {
    const download = kind === "web" ? await this.getWebDownload(torrentId) : await this.getDownload(torrentId);
    const file = download?.files.find(candidate => candidate.id === fileId);
    if (!download || !file) throw new TorBoxClientError("The TorBox file was not found.", 404, "torbox_file_not_found");
    if (!download.ready) throw new TorBoxClientError("TorBox is still preparing this download.", 409, "torbox_download_not_ready");
    if (!file.streamable) throw new TorBoxClientError("That TorBox file is not a supported media stream.", 415, "torbox_file_not_streamable");
    return { download, file };
  }

  private assertConfigurationUnchanged() {
    if (this.configuration.apiKey !== getTorBoxConfiguration().apiKey) throw new TorBoxClientError("TorBox configuration changed while preparing this link. Try again.", 503, "torbox_configuration_changed");
  }

  private async account(): Promise<unknown> {
    return (await this.call("user/me?settings=false", { method: "GET" })).data;
  }

  private async call(path: string, init: RequestInit, maxBytes = MAX_JSON_BYTES, timeoutMs = 15_000): Promise<TorBoxResponse & { responseBytes: number }> {
    const apiKey = this.configuration.apiKey;
    if (!apiKey) throw new TorBoxClientError("TorBox is not configured.", 503, "torbox_not_configured");
    let response: Response;
    try {
      response = await this.fetcher(`${TORBOX_API_ROOT}/${path}`, {
        ...init,
        redirect: "manual",
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      await reportFailure({ code: "torbox.unreachable", category: "torbox", severity: "warning", message: "TorBox could not be reached.",
        subject: path.split("?")[0], detail: { method: init.method ?? "GET",
            reason: torboxTransportReason(error) } });
      throw new TorBoxClientError("TorBox could not be reached.", 502, "torbox_unavailable");
    }
    if (response.status >= 300 && response.status < 400) throw new TorBoxClientError("TorBox returned an unexpected redirect.", 502, "torbox_redirect_blocked");
    const { text, bytes } = await boundedResponseText(response, maxBytes);
    let payload: TorBoxResponse;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new TypeError();
      payload = parsed as TorBoxResponse;
    }
    catch {
      if (response.status !== 429) throw new TorBoxClientError("TorBox returned an invalid response.", 502, "torbox_invalid_response");
      payload = {};
    }
    // An empty account is a cache miss, not an acquisition failure. Scope this
    // exception to the observed mylist response; auth and provider outages still fail.
    if (path.startsWith("torrents/mylist?") && (response.ok || response.status === 404)
      && payload.success === false && payload.detail?.trim() === "No torrents found for this user."
      // Observed 2026-11-14: an empty web download list is a 404 ITEM_NOT_FOUND with success:true.
      || path.startsWith("webdl/mylist?limit=") && response.status === 404 && payload.error === "ITEM_NOT_FOUND") {
      return { success: true, data: [], responseBytes: bytes };
    }
    if (!response.ok || payload.success === false) {
      const authenticationFailed = response.status === 401 || response.status === 403;
      // Ordinary 4xx answers (not found, already added) are normal flow, not failures to triage.
      if (authenticationFailed || response.status === 429 || response.status >= 500) await reportFailure(authenticationFailed
        ? { code: "torbox.auth_rejected", category: "torbox", severity: "error", message: "TorBox rejected the configured API key.", detail: { status: response.status } }
        : { code: response.status === 429 ? "torbox.rate_limited" : "torbox.request_failed", category: "torbox", severity: "warning",
          message: response.status === 429 ? "TorBox rate-limited Novi." : "TorBox rejected a request.", subject: path.split("?")[0],
          detail: { status: response.status, ...(typeof payload.error === "string" ? { providerError: payload.error.slice(0, 80) } : {}) } });
      const retryAfter = response.status === 429 ? linkRetryAfter(response.headers.get("retry-after")) : undefined;
      throw new TorBoxClientError(authenticationFailed ? "TorBox rejected the configured API key." : "TorBox rejected the request.", authenticationFailed || response.ok ? 502 : response.status, authenticationFailed ? "torbox_auth_failed" : "torbox_request_failed", retryAfter);
    }
    return { ...payload, responseBytes: bytes };
  }
}

// Call Workers fetch without a client receiver. Keep one wrapper per
// underlying fetcher so account listings still follow the fetcher's lifetime.
const wrappedFetchers = new WeakMap<typeof fetch, typeof fetch>();
function defaultTorBoxFetch(): typeof fetch {
  const fetcher = globalThis.fetch;
  const existing = wrappedFetchers.get(fetcher);
  if (existing) return existing;
  const wrapped: typeof fetch = (input, init) => fetcher(input, init);
  wrappedFetchers.set(fetcher, wrapped);
  return wrapped;
}

function torboxTransportReason(error: unknown) {
  const { name, message } = (error ?? {}) as { name?: string; message?: string };
  if (name === "TimeoutError") return "timeout";
  if (/illegal invocation/i.test(message ?? "")) return "illegal_invocation";
  if (/too many subrequests/i.test(message ?? "")) return "subrequest_limit";
  if (/different (request|invocation)|I\/O objects created in the context/i.test(message ?? "")) return "request_context";
  if (/network connection lost/i.test(message ?? "")) return "connection_lost";
  return "transport";
}

/** Limit bytes while reading, including chunked bodies and inaccurate headers. */
async function boundedResponseText(response: Response, maxBytes: number) {
  const tooLarge = () => new TorBoxClientError(maxBytes === MAX_JSON_BYTES
    ? "TorBox returned an API response that is too large for Novi to inspect safely."
    : "TorBox returned a torrent file list that is too large for Novi to inspect safely.", 502, "torbox_response_too_large");
  const declared = response.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!response.body) return { text: "", bytes: 0 };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return { text: parts.join(""), bytes };
  } catch (error) {
    if (error instanceof TorBoxClientError) throw error;
    throw new TorBoxClientError("TorBox's response was interrupted. Please try again.", 502, "torbox_unavailable");
  } finally { reader.releaseLock(); }
}

function linkRetryAfter(value: string | null) {
  const seconds = value && /^\d+$/.test(value) ? Number(value) : value ? Math.ceil((Date.parse(value) - Date.now()) / 1000) : 5;
  return Number.isFinite(seconds) ? Math.max(1, seconds) : 5;
}

/** TorBox can put the full account key in generated CDN URLs, not just permalinks. */
export function assertBrowserSafeTorBoxUrl(url: URL) {
  const { apiKey, allowClientKeyExposure } = getTorBoxConfiguration();
  let decoded = url.href;
  for (let pass = 0; pass < 3; pass += 1) { try { decoded = decodeURIComponent(decoded); } catch { break; } }
  if (!apiKey || !decoded.includes(apiKey)) return;
  if (!allowClientKeyExposure) throw new TorBoxClientError("TorBox requires your account credential for this CDN link. Choose Try streaming through Novi to keep the key private.", 409, "torbox_direct_credential_required");
  // Consent applies to TorBox delivery only, never to arbitrary third parties.
  if (!isProviderCdnHost(url.hostname)) throw new TorBoxClientError("TorBox returned an unrecognized CDN for credential-bearing direct playback. Choose Try streaming through Novi.", 409, "torbox_direct_cdn_unrecognized");
}

const PROVIDER_CDN_DOMAINS = ["torbox.app", "tb-cdn.io", "tb-cdn.earth", "tb-cdn.cx"];
/** TorBox delivery hosts; the API host itself never serves browser media. */
function isProviderCdnHost(hostname: string) {
  return hostname !== "api.torbox.app" && PROVIDER_CDN_DOMAINS.some(domain => hostname.endsWith(`.${domain}`));
}

function isMagnet(value: string) {
  return value.length <= 8192 && /^magnet:\?xt=urn:btih:[a-z0-9]{32,64}(?:&|$)/i.test(value);
}

function normalizeDownload(record: TorBoxTorrentRecord): TorBoxDownload[] {
  const id=integerId(record.id,false);if (id===null || !record.name) return [];
  const state = record.download_state || "unknown";
  const ready = record.download_finished === true || record.download_present === true || state === "cached" || state === "completed" || state === "downloaded";
  return [{
    id, name: record.name, hash: typeof record.hash === "string" ? record.hash.toLowerCase() : null, state,
    progress: typeof record.progress === "number" ? Math.min(1, Math.max(0, record.progress)) : ready ? 1 : 0,
    size: typeof record.size === "number" && record.size >= 0 ? record.size : null,
    ready, cached: record.cached === true, airlocked: record.airlocked === true,
    createdAt: typeof record.created_at === "string" && Number.isFinite(Date.parse(record.created_at)) ? record.created_at : null,
    files: (record.files ?? []).flatMap((file): TorBoxFile[] => {
      const fileId=integerId(file.id,true);if (fileId===null || !(file.short_name || file.name) || file.infected === true) return [];
      const mediaType = file.mimetype || null;
      const name = file.short_name || file.name!;
      return [{ id:fileId, name, size: typeof file.size === "number" && file.size >= 0 ? file.size : null, mediaType, streamable: Boolean(mediaType?.startsWith("video/") || mediaType?.startsWith("audio/") || /\.(mkv|mp4|m4v|webm|avi|mov|m4b|m4a|mp3|aac|flac|ogg|opus)$/i.test(name)) }];
    }),
  }];
}
function normalizeWebDownload(record: TorBoxWebRecord): TorBoxDownload[] {
  return normalizeDownload(record).map((download) => ({ ...download, kind: "web" as const, createdAt: typeof record.created_at === "string" ? record.created_at : null, sourceUrl: httpsUrl(record.original_url) }));
}
/** "H:MM:SS(.ffffff)" to whole seconds; anything else is unknown. */
export function parseStreamDuration(value: unknown): number | null {
  const match = typeof value === "string" ? /^(\d{1,3}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(value.trim()) : null;
  if (!match) return null;
  const seconds = Math.floor(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]));
  return seconds > 0 ? seconds : null;
}
function httpsUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try { return new URL(value).protocol === "https:" ? value : null; } catch { return null; }
}
function integerId(value:number|string|undefined,allowZero:boolean){const number=typeof value==="string"&&/^\d+$/.test(value)?Number(value):value;return Number.isSafeInteger(number)&&Number(number)>=(allowZero?0:1)?Number(number):null}

function subtitleScore(subtitle: string, media: string) {
  const lower = subtitle.toLowerCase();
  const english = /(?:^|[._\- ()])(en|eng|english)(?:[._\- ()]|$)/.test(lower) ? 100 : 0;
  const forced = /(?:^|[._\- ()])forced(?:[._\- ()]|$)/.test(lower) ? -10 : 0;
  const mediaStem = media.toLowerCase().replace(/\.[^.]+$/, "");
  const subtitleStem = lower.replace(/\.(srt|vtt)$/, "").replace(/[._\- ](en|eng|english|forced)$/i, "");
  return english + forced + (subtitleStem === mediaStem ? 50 : 0);
}
