import { parse } from "node-html-parser";
import type { NormalizedIndexerResult } from "./types";
import { parseAudiobookBayDetail, parseAudiobookBaySearch } from "./audiobookbay.ts";
import { retryAfterMs } from "./retry-after.ts";

export interface NativeIndexer {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
}

export interface NativeSearchInput {
  query: string;
  imdbId?: string | null;
  mediaType?: "series" | "movie" | "audiobook";
  season?: number | null;
  episode?: number | null;
}

export const nativeIndexerDefaults: readonly NativeIndexer[] = [
  { id: "audiobookbay", name: "AudiobookBay", enabled: true, priority: 10 },
  { id: "1337x", name: "1337x", enabled: true, priority: 25 },
  { id: "animetosho", name: "AnimeTosho", enabled: true, priority: 25 },
  { id: "isohunt2", name: "Isohunt2", enabled: true, priority: 25 },
  { id: "limetorrents", name: "LimeTorrents", enabled: true, priority: 25 },
  { id: "thepiratebay", name: "ThePirateBay", enabled: true, priority: 25 },
  { id: "torrentdownloads", name: "TorrentDownloads", enabled: true, priority: 25 },
  { id: "torrentio", name: "Torrentio", enabled: true, priority: 25 },
] as const;

class NativeIndexerError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs?: number;
  constructor(message: string, code = "native_indexer_failed", status = 502, retryDelay?: number) { super(message); this.code = code; this.status = status; this.retryAfterMs = retryDelay; this.name = "NativeIndexerError"; }
}

export async function searchNativeIndexer(indexer: NativeIndexer, input: NativeSearchInput, signal?: AbortSignal): Promise<NormalizedIndexerResult[]> {
  if (indexer.id === "audiobookbay") return input.mediaType === "audiobook" ? searchAudiobookBay(indexer, input.query, signal) : [];
  if (input.mediaType === "audiobook" && (indexer.id === "torrentio" || indexer.id === "animetosho")) return [];
  switch (indexer.id) {
    case "thepiratebay": return searchPirateBay(indexer, input.query, signal);
    case "animetosho": return searchAnimeTosho(indexer, input.query, signal);
    case "limetorrents": return searchLimeTorrents(indexer, input.query, signal);
    case "torrentdownloads": return searchTorrentDownloads(indexer, input.query, signal);
    case "1337x": return input.imdbId ? searchTorrentio(indexer, input, signal, "providers=1337x|sort=qualitysize|qualityfilter=scr,cam") : search1337x(indexer, input.query, signal);
    case "torrentio": return searchTorrentio(indexer, input, signal);
    case "isohunt2": return searchIsohunt(indexer, input.query, signal);
    default: throw new NativeIndexerError(`${indexer.name} has no native adapter.`, "native_adapter_missing");
  }
}

async function searchAudiobookBay(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const terms = query.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!terms) return [];
  const url = new URL("https://audiobookbay.lu/"); url.searchParams.set("s", terms);
  const rows = parseAudiobookBaySearch(await responseText(url, "text/html", signal)).slice(0, 15);
  const settled = await Promise.allSettled(rows.map(async (row) => {
    const html = await responseText(new URL(row.href), "text/html", signal);
    const detail = parseAudiobookBayDetail(html);
    if (!detail) return null;
    const traits = [row.format, row.bitrate, detail.unabridged ? "Unabridged" : null].filter(Boolean).join(" ");
    const title = traits ? `${row.title} [${traits}]` : row.title;
    return result(indexer, detail.infoHash, title, row.publishedAt ? Date.parse(row.publishedAt) / 1000 : null, row.size, null, null, makeMagnet(detail.infoHash, row.title), [3030]);
  }));
  return settled.flatMap((item) => item.status === "fulfilled" && item.value ? [item.value] : []);
}

export async function resolveNativeSource(providerId: string, source: string): Promise<{ magnet?: string; file?: Uint8Array; filename?: string }> {
  if (isMagnet(source)) return { magnet: source };
  const allowed: Record<string, string[]> = {
    "1337x": ["1337x.to", "1337x.st", "x1337x.ws", "x1337x.eu", "x1337x.cc"],
    torrentdownloads: ["www.torrentdownloads.pro", "torrentdownloads.pro"],
    isohunt2: ["isohunt-official.lol"],
  };
  const url = new URL(source);
  if (!allowed[providerId]?.includes(url.hostname)) throw new NativeIndexerError("The provider returned a source from an untrusted host.", "native_source_host_blocked", 400);
  const html = await responseText(url, "text/html", AbortSignal.timeout(15_000), "manual");
  const root = parse(html);
  const magnet = root.querySelector("a[href^='magnet:?xt=urn:btih:']")?.getAttribute("href");
  if (magnet && isMagnet(magnet)) return { magnet };
  const torrent = root.querySelector("a[href*='/torrent/'][href$='.torrent']")?.getAttribute("href") || root.querySelector("a[href*='itorrents.org/torrent/']")?.getAttribute("href");
  const hash = torrent?.match(/\/torrent\/([a-f0-9]{40})/i)?.[1];
  if (hash) return { magnet: makeMagnet(hash, root.querySelector("h1")?.text.trim() || "Novi release") };
  throw new NativeIndexerError("The provider did not expose a usable magnet or torrent source.", "native_source_missing", 404);
}

async function searchPirateBay(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL("https://apibay.org/q.php");
  url.search = new URLSearchParams({ q: query, cat: "200,201,205,207,208,211,212" }).toString();
  const values = await responseJson<unknown[]>(url, signal);
  return values.slice(0, 50).flatMap((raw): NormalizedIndexerResult[] => {
    const item = record(raw); const hash = string(item.info_hash); const title = string(item.name);
    if (!title || !/^[a-f0-9]{40}$/i.test(hash) || item.id === "0") return [];
    return [result(indexer, hash, title, number(item.added, true), number(item.size), number(item.seeders), number(item.leechers), makeMagnet(hash, title), [number(item.category) ?? 2000])];
  });
}

async function searchAnimeTosho(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL("https://feed.animetosho.org/json");
  url.search = new URLSearchParams({ q: query, only_tor: "1" }).toString();
  const values = await responseJson<unknown[]>(url, signal);
  return values.slice(0, 50).flatMap((raw): NormalizedIndexerResult[] => {
    const item = record(raw); const title = string(item.title); const magnet = string(item.magnet_uri); const id = string(item.id || item.tosho_id || item.info_hash || magnet);
    if (!title || !id || !isMagnet(magnet)) return [];
    return [result(indexer, id, title, number(item.timestamp, true), number(item.total_size), number(item.seeders), number(item.leechers), magnet, [5070])];
  });
}

async function searchLimeTorrents(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL(`https://www.limetorrents.fun/search/all/${encodeURIComponent(query.replace(/\//g, " "))}/date/1/`);
  const root = parse(await responseText(url, "text/html", signal));
  return root.querySelectorAll(".table2 tr[bgcolor]").slice(0, 50).flatMap((row): NormalizedIndexerResult[] => {
    const links = row.querySelectorAll("div.tt-name > a"); const detail = links.find((link) => link.getAttribute("href")?.includes("-torrent-")); const torrent = links.find((link) => link.getAttribute("href")?.includes("/torrent/"))?.getAttribute("href") || "";
    const title = detail?.text.trim() || ""; const hash = torrent.match(/\/torrent\/([a-f0-9]{40})/i)?.[1]; const cells = row.querySelectorAll("td");
    if (!title || !hash) return [];
    return [result(indexer, hash, title, null, parseSize(cells[2]?.text || ""), integer(row.querySelector(".tdseed")?.text || ""), integer(row.querySelector(".tdleech")?.text || ""), makeMagnet(hash, title), categoryFromText(cells[1]?.text || ""))];
  });
}

async function searchTorrentDownloads(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL("https://www.torrentdownloads.pro/search/"); url.searchParams.set("search", query);
  const root = parse(await responseText(url, "text/html", signal));
  return root.querySelectorAll("div.inner_container > div").filter((node) => node.querySelector("p a[href^='/torrent/']")).slice(0, 50).flatMap((row): NormalizedIndexerResult[] => {
    const anchor = row.querySelector("p a[href^='/torrent/']")!; const href = anchor.getAttribute("href"); const title = (anchor.getAttribute("title") || anchor.text).replace(/^View torrent info\s*:\s*/i, "").trim(); const spans = row.querySelectorAll("span");
    if (!href || !title) return [];
    return [result(indexer, href, title, null, parseSize(spans[3]?.text || ""), integer(spans[2]?.text || ""), integer(spans[1]?.text || ""), new URL(href, url).toString(), [])];
  });
}

async function search1337x(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL(`https://1337x.to/search/${encodeURIComponent(query.replace(/\//g, " "))}/1/`);
  const root = parse(await responseText(url, "text/html", signal));
  return root.querySelectorAll("tr").filter((node) => node.querySelector("a[href^='/torrent/']")).slice(0, 50).flatMap((row): NormalizedIndexerResult[] => {
    const anchor = row.querySelector("a[href^='/torrent/']")!; const href = anchor.getAttribute("href"); const title = anchor.text.trim(); const cells = row.querySelectorAll("td");
    if (!href || !title) return [];
    return [result(indexer, href, title, null, parseSize(cells[4]?.text || ""), integer(cells[1]?.text || ""), integer(cells[2]?.text || ""), new URL(href, url).toString(), [])];
  });
}

async function searchIsohunt(indexer: NativeIndexer, query: string, signal?: AbortSignal) {
  const url = new URL("https://isohunt-official.lol/torrents/"); url.searchParams.set("ihq", query);
  const root = parse(await responseText(url, "text/html", signal));
  return root.querySelectorAll("a[href^='magnet:?xt=urn:btih:']").slice(0, 50).flatMap((anchor): NormalizedIndexerResult[] => {
    const magnet = anchor.getAttribute("href") || ""; const title = anchor.closest("tr")?.querySelector("a")?.text.trim() || anchor.getAttribute("title") || "";
    if (!title || !isMagnet(magnet)) return [];
    return [result(indexer, magnet.match(/btih:([^&]+)/i)?.[1] || magnet, title, null, null, null, null, magnet, [])];
  });
}

async function searchTorrentio(indexer: NativeIndexer, input: NativeSearchInput, signal?: AbortSignal, options = "providers=yts,eztv,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,horriblesubs,nyaasi,tokyotosho,anidex|sort=qualitysize|qualityfilter=scr,cam") {
  if (!input.imdbId || !/^tt\d{7,10}$/.test(input.imdbId)) throw new NativeIndexerError("Torrentio needs an IMDb ID and is used from content detail pages.", "torrentio_metadata_required", 422);
  const kind = input.mediaType === "series" ? "series" : "movie";
  const suffix = kind === "series" ? `:${input.season || 1}:${input.episode || 1}` : "";
  const url = new URL(`${options}/stream/${kind}/${input.imdbId}${suffix}.json`, "https://torrentio.strem.fun/");
  const payload = await responseJson<{ streams?: unknown[] }>(url, signal);
  return (payload.streams ?? []).slice(0, 50).flatMap((raw): NormalizedIndexerResult[] => {
    const item = record(raw); const source = string(item.url); const hash = source.match(/\/([a-f0-9]{40})(?:\?|$)/i)?.[1] || string(item.infoHash); const title = string(item.title).split("\n")[0] || string(item.name);
    if (!title || !/^[a-f0-9]{40}$/i.test(hash)) return [];
    const full = string(item.title); return [result(indexer, hash, title, null, parseSize(full.match(/💾\s*([^\n]+)/)?.[1] || ""), integer(full.match(/👤\s*(\d+)/)?.[1] || ""), null, makeMagnet(hash, title), [])];
  });
}

function result(indexer: NativeIndexer, resultId: string, title: string, timestamp: number | null, size: number | null, seeders: number | null, leechers: number | null, sourceUrl: string, categories: number[]): NormalizedIndexerResult {
  return { providerId: indexer.id, providerName: indexer.name, protocol: "native", resultId, title, publishedAt: timestamp ? new Date(timestamp * 1000).toISOString() : null, size, categories, seeders, peers: leechers, grabs: null, sourceUrl };
}
async function responseText(url: URL, accept: string, signal?: AbortSignal, redirect: RequestRedirect = "follow") { const response = await fetch(url, { headers: { accept, "user-agent": "Novi/0.10 (+https://github.com/ManneredZebra/Novi)" }, redirect, signal }); if (response.status >= 300 && response.status < 400) throw new NativeIndexerError("Provider returned a redirect that Novi blocked.", "provider_redirect_blocked"); if (!response.ok) throw new NativeIndexerError(`Provider returned HTTP ${response.status}.`, response.status === 403 ? "provider_access_blocked" : "provider_unavailable", response.status === 429 ? 429 : 502, retryAfterMs(response.headers.get("retry-after"))); const text = await response.text(); if (text.length > 2_000_000) throw new NativeIndexerError("Provider returned an oversized response.", "provider_response_too_large"); return text; }
async function responseJson<T>(url: URL, signal?: AbortSignal): Promise<T> { const text = await responseText(url, "application/json", signal); try { return JSON.parse(text) as T; } catch { throw new NativeIndexerError("Provider returned invalid JSON.", "provider_invalid_response"); } }
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function string(value: unknown) { return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""; }
function number(value: unknown, unix = false) { const parsed = Number(value); return Number.isFinite(parsed) && parsed >= 0 ? (unix ? parsed : parsed) : null; }
function integer(value: string) { const parsed = Number(value.replace(/[^0-9]/g, "")); return Number.isFinite(parsed) ? parsed : null; }
function parseSize(value: string) { const match = value.trim().match(/([\d.]+)\s*(B|KB|MB|GB|TB)/i); if (!match) return null; return Number(match[1]) * 1024 ** ["B", "KB", "MB", "GB", "TB"].indexOf(match[2].toUpperCase()); }
function categoryFromText(value: string) { const lower = value.toLowerCase(); return lower.includes("tv") ? [5000] : lower.includes("movie") ? [2000] : lower.includes("anime") ? [5070] : [] ; }
function isMagnet(value: string) { return /^magnet:\?xt=urn:btih:[a-z0-9]{32,64}(?:&|$)/i.test(value); }
function makeMagnet(hash: string, title: string) { return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`; }
