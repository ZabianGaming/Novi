import { upsertCloudCatalog, type CatalogItemInput } from "../media-items/cloud-catalog.ts";
import { upsertCloudSources, type SourceInput } from "./cloud-store.ts";

function canonicalVideoItemId(input: { tvdbId: number; mediaType: "movie" | "series"; seasonNumber?: number | null; episodeNumber?: number | null }) { const parent = `item_${input.mediaType}_tvdb_${input.tvdbId}`; return input.mediaType === "series" && input.seasonNumber != null && input.episodeNumber != null ? `${parent}_s${input.seasonNumber}_e${input.episodeNumber}` : parent; }

export async function registerTorboxPlaybackSource(_database: D1Database | undefined, input: { tvdbId: number; mediaType: "movie" | "series"; title: string; seasonNumber?: number | null; episodeNumber?: number | null; torrentId: number; fileId: number; fileName?: string | null }) {
  const stamp = new Date().toISOString(); const parent = `item_${input.mediaType}_tvdb_${input.tvdbId}`; const id = canonicalVideoItemId(input); const seasonId = id === parent ? null : `${parent}_season_${input.seasonNumber}`; const source = `source_torbox_${input.torrentId}_${input.fileId}`; const container = extension(input.fileName);
  const items: CatalogItemInput[] = [{ id: parent, kind: input.mediaType, preferred_title: input.title, sort_title: input.title.toLowerCase(), state: "active", created_at: stamp, updated_at: stamp }];
  if (seasonId) items.push({ id: seasonId, kind: "season", parent_id: parent, preferred_title: `Season ${input.seasonNumber}`, sort_title: `${input.title.toLowerCase()} season ${input.seasonNumber}`, index_number: input.seasonNumber, state: "active", created_at: stamp, updated_at: stamp });
  if (id !== parent) items.push({ id, kind: "episode", parent_id: seasonId, preferred_title: `${input.title} S${input.seasonNumber}E${input.episodeNumber}`, sort_title: `${input.title.toLowerCase()} ${input.seasonNumber} ${input.episodeNumber}`, index_number: input.episodeNumber, parent_index_number: input.seasonNumber, state: "active", created_at: stamp, updated_at: stamp });
  const sources: SourceInput[] = [{ id: source, item_id: id, provider: "torbox", provider_key: `${input.torrentId}:${input.fileId}`, protocol: "https", display_name: input.fileName || input.title, container, available: true, seekable: true, requires_opening: true, supports_range: true, fingerprint: `torbox:${input.torrentId}:${input.fileId}` }];
  const externalIds = [{ item_id: parent, provider: "tvdb", external_id: String(input.tvdbId) }];
  await upsertCloudCatalog(items.map((item) => ({ ...item, preserve_title: ["movie", "series", "episode"].includes(item.kind) })), externalIds);
  await upsertCloudSources(sources);
  return id;
}

/** Personal web-download videos: a catalog item with no external IDs. */
export async function registerCustomPlaybackSource(_database: D1Database | undefined, input: { webId: number; fileId: number; title: string; fileName: string }) {
  const stamp = new Date().toISOString(); const id = `item_custom_web_${input.webId}_${input.fileId}`; const sourceId = `source_torbox_web_${input.webId}_${input.fileId}`;
  const providerKey = `web:${input.webId}:${input.fileId}`; const fingerprint = `torbox:web:${input.webId}:${input.fileId}`; const container = extension(input.fileName);
  const items: CatalogItemInput[] = [{ id, kind: "movie", preferred_title: input.title, sort_title: input.title.toLowerCase(), state: "active", created_at: stamp, updated_at: stamp }];
  const sources: SourceInput[] = [{ id: sourceId, item_id: id, provider: "torbox", provider_key: providerKey, protocol: "https", display_name: input.fileName, container, available: true, seekable: true, requires_opening: true, supports_range: true, fingerprint }];
  await upsertCloudCatalog(items.map((item) => ({ ...item, preserve_title: false })), []);
  await upsertCloudSources(sources);
  return id;
}

function extension(value?: string | null) { const match = String(value || "").toLowerCase().match(/\.([a-z0-9]{2,8})$/); return match?.[1] === "m4b" ? "m4a" : match?.[1] || null; }
