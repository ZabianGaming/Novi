import { XMLParser } from "fast-xml-parser";
import { assertSafeIndexerUrl, IndexerPolicyError } from "./network-policy.ts";
import type { IndexerConfiguration, NormalizedIndexerResult } from "./types";
import { retryAfterMs } from "./retry-after.ts";

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false });

type XmlRecord = Record<string, unknown>;

export class IndexerClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs?: number;
  constructor(message: string, code: string, status = 502, retryAfterMs?: number) {
    super(message);
    this.code = code; this.status = status; this.retryAfterMs = retryAfterMs;
    this.name = "IndexerClientError";
  }
}

export class IndexerClient {
  private readonly fetcher: typeof fetch;
  constructor(fetcher: typeof fetch = fetch) { this.fetcher = fetcher; }

  async search(indexer: IndexerConfiguration, query: string, signal?: AbortSignal): Promise<NormalizedIndexerResult[]> {
    let endpoint: URL;
    try {
      endpoint = assertSafeIndexerUrl(indexer.baseUrl, indexer.allowPrivateAddress);
    } catch (error) {
      if (error instanceof IndexerPolicyError) throw new IndexerClientError(error.message, "indexer_policy_blocked", 400);
      throw error;
    }

    endpoint.searchParams.set("t", "search");
    endpoint.searchParams.set("q", query);
    endpoint.searchParams.set("apikey", indexer.apiKey);
    endpoint.searchParams.set("extended", "1");
    endpoint.searchParams.set("limit", "50");
    if (indexer.categories.length) endpoint.searchParams.set("cat", indexer.categories.join(","));

    let response: Response;
    try {
      response = await this.fetcher(endpoint, {
        headers: { accept: "application/rss+xml, application/xml, text/xml" },
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new IndexerClientError(`${indexer.name} exceeded the search deadline.`, "indexer_timeout", 504);
      }
      throw new IndexerClientError(`${indexer.name} could not be reached.`, "indexer_unavailable");
    }

    if (response.status >= 300 && response.status < 400) {
      throw new IndexerClientError(`${indexer.name} returned a redirect that was blocked by network policy.`, "indexer_redirect_blocked");
    }
    if (!response.ok) {
      const status = response.status === 429 ? 429 : 502;
      throw new IndexerClientError(`${indexer.name} rejected the search request (HTTP ${response.status}).`, "indexer_search_failed", status, retryAfterMs(response.headers.get("retry-after")));
    }

    const xml = await response.text();
    if (xml.length > 2_000_000) throw new IndexerClientError(`${indexer.name} returned an oversized response.`, "indexer_response_too_large");

    let document: XmlRecord;
    try {
      document = parser.parse(xml) as XmlRecord;
    } catch {
      throw new IndexerClientError(`${indexer.name} returned invalid XML.`, "indexer_invalid_response");
    }

    const protocolError = asRecord(document.error);
    if (protocolError) throw new IndexerClientError(`${indexer.name} reported a protocol error.`, "indexer_protocol_error");

    const rss = asRecord(document.rss);
    const channel = asRecord(rss?.channel);
    const items = asArray(channel?.item).map(asRecord).filter((item): item is XmlRecord => Boolean(item));
    return items.flatMap((item) => normalizeItem(indexer, item));
  }

  async resolveTorrentSource(indexer: IndexerConfiguration, value: string): Promise<{ magnet?: string; file?: Uint8Array; filename?: string }> {
    if (/^magnet:\?xt=urn:btih:[a-z0-9]{32,64}(?:&|$)/i.test(value)) return { magnet: value };
    const endpoint = assertSafeIndexerUrl(indexer.baseUrl, indexer.allowPrivateAddress);
    let source: URL;
    try { source = assertSafeIndexerUrl(new URL(value, endpoint).toString(), indexer.allowPrivateAddress); }
    catch (error) { if (error instanceof IndexerPolicyError) throw new IndexerClientError(error.message, "indexer_source_policy_blocked", 400); throw error; }
    if (source.origin !== endpoint.origin) throw new IndexerClientError(`${indexer.name} returned a download from an untrusted host.`, "indexer_source_host_blocked", 400);
    let response: Response;
    try { response = await this.fetcher(source, { headers: { accept: "application/x-bittorrent, application/octet-stream" }, redirect: "manual", signal: AbortSignal.timeout(15_000) }); }
    catch { throw new IndexerClientError(`${indexer.name} could not provide the torrent file.`, "indexer_source_unavailable"); }
    if (!response.ok || (response.status >= 300 && response.status < 400)) throw new IndexerClientError(`${indexer.name} rejected the torrent download.`, "indexer_source_failed");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > 10_000_000) throw new IndexerClientError("The torrent file is too large.", "indexer_source_too_large", 413);
    const file = new Uint8Array(await response.arrayBuffer());
    if (!file.length || file.length > 10_000_000 || file[0] !== 100) throw new IndexerClientError(`${indexer.name} returned an invalid torrent file.`, "indexer_source_invalid");
    return { file, filename: safeFilename(source.pathname) };
  }
}

function normalizeItem(indexer: IndexerConfiguration, item: XmlRecord): NormalizedIndexerResult[] {
  const title = text(item.title);
  const guidRecord = asRecord(item.guid);
  const resultId = text(guidRecord?.["#text"] ?? item.guid) || text(item.link);
  if (!title || !resultId) return [];

  const attrs = new Map<string, string[]>();
  for (const raw of [...asArray(item["newznab:attr"]), ...asArray(item["torznab:attr"])]) {
    const attr = asRecord(raw);
    const name = text(attr?.name);
    const value = text(attr?.value);
    if (!name || !value) continue;
    attrs.set(name, [...(attrs.get(name) ?? []), value]);
  }
  const enclosure = asRecord(item.enclosure);
  const sourceUrl = text(enclosure?.url) || text(item.link);

  return [{
    providerId: indexer.id,
    providerName: indexer.name,
    protocol: indexer.protocol,
    resultId,
    title,
    publishedAt: toIsoDate(text(item.pubDate)),
    size: number(attrs.get("size")?.[0] ?? enclosure?.length),
    categories: (attrs.get("category") ?? []).map(number).filter((value): value is number => value !== null),
    seeders: number(attrs.get("seeders")?.[0]),
    peers: number(attrs.get("peers")?.[0]),
    grabs: number(attrs.get("grabs")?.[0]),
    ...((attrs.has("language") || attrs.has("audiolanguage") || attrs.has("audio_language")) ? {
      languageTags: [...(attrs.get("language") ?? []), ...(attrs.get("audiolanguage") ?? []), ...(attrs.get("audio_language") ?? [])],
    } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
  }];
}

function asRecord(value: unknown): XmlRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as XmlRecord : null;
}
function asArray(value: unknown): unknown[] { return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]; }
function text(value: unknown): string { return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""; }
function number(value: unknown): number | null { const parsed = Number(value); return Number.isFinite(parsed) && parsed >= 0 ? parsed : null; }
function toIsoDate(value: string): string | null { const date = new Date(value); return value && Number.isFinite(date.valueOf()) ? date.toISOString() : null; }
function safeFilename(pathname: string) { const value = pathname.split("/").pop() || "release.torrent"; return /^[a-z0-9._-]{1,160}$/i.test(value) ? value : "release.torrent"; }
