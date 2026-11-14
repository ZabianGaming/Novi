import { ensureNoviSchema } from "../persistence.ts";
import { upsertCloudCatalog, type CatalogItemInput } from "../media-items/cloud-catalog.ts";
import { cloudSourcesEnabled, SourceStorageError, upsertCloudSources, type SourceInput, commitSourceRegistration } from "./cloud-store.ts";

function safePart(value: string | number) { return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "unknown"; }
function canonicalVideoItemId(input: { tvdbId: number; mediaType: "movie" | "series"; seasonNumber?: number | null; episodeNumber?: number | null }) { const parent = `item_${input.mediaType}_tvdb_${input.tvdbId}`; return input.mediaType === "series" && input.seasonNumber != null && input.episodeNumber != null ? `${parent}_s${input.seasonNumber}_e${input.episodeNumber}` : parent; }
function canonicalAudiobookItemId(bookId: string, assetId: string) { return `item_audiobook_${safePart(bookId)}_chapter_${safePart(assetId)}`; }

export async function registerTorboxPlaybackSource(database: D1Database | undefined, input: { tvdbId: number; mediaType: "movie" | "series"; title: string; seasonNumber?: number | null; episodeNumber?: number | null; torrentId: number; fileId: number; fileName?: string | null }) {
  const stamp = new Date().toISOString(); const parent = `item_${input.mediaType}_tvdb_${input.tvdbId}`; const id = canonicalVideoItemId(input); const seasonId = id === parent ? null : `${parent}_season_${input.seasonNumber}`; const source = `source_torbox_${input.torrentId}_${input.fileId}`; const container = extension(input.fileName);
  const items: CatalogItemInput[] = [{ id: parent, kind: input.mediaType, preferred_title: input.title, sort_title: input.title.toLowerCase(), state: "active", created_at: stamp, updated_at: stamp }];
  if (seasonId) items.push({ id: seasonId, kind: "season", parent_id: parent, preferred_title: `Season ${input.seasonNumber}`, sort_title: `${input.title.toLowerCase()} season ${input.seasonNumber}`, index_number: input.seasonNumber, state: "active", created_at: stamp, updated_at: stamp });
  if (id !== parent) items.push({ id, kind: "episode", parent_id: seasonId, preferred_title: `${input.title} S${input.seasonNumber}E${input.episodeNumber}`, sort_title: `${input.title.toLowerCase()} ${input.seasonNumber} ${input.episodeNumber}`, index_number: input.episodeNumber, parent_index_number: input.seasonNumber, state: "active", created_at: stamp, updated_at: stamp });
  const sources: SourceInput[] = [{ id: source, item_id: id, provider: "torbox", provider_key: `${input.torrentId}:${input.fileId}`, protocol: "https", display_name: input.fileName || input.title, container, available: true, seekable: true, requires_opening: true, supports_range: true, fingerprint: `torbox:${input.torrentId}:${input.fileId}` }];
  const externalIds = [{ item_id: parent, provider: "tvdb", external_id: String(input.tvdbId) }];
  if (cloudSourcesEnabled()) {
    await upsertCloudCatalog(items.map((item) => ({ ...item, preserve_title: ["movie", "series", "episode"].includes(item.kind) })), externalIds);
    await upsertCloudSources(sources);
    return id;
  }
  if (!database) throw new SourceStorageError();
  await ensureNoviSchema(database);
  const statements = [database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,state,metadata_revision,created_at,updated_at) VALUES (?,?,NULL,?,?, 'active',1,?,?) ON CONFLICT(id) DO UPDATE SET state='active',updated_at=excluded.updated_at").bind(parent,input.mediaType,input.title,input.title.toLowerCase(),stamp,stamp)];
  if (seasonId) statements.push(database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,index_number,state,metadata_revision,created_at,updated_at) VALUES (?,'season',?,?,?,?,'active',1,?,?) ON CONFLICT(id) DO UPDATE SET state='active',updated_at=excluded.updated_at").bind(seasonId,parent,`Season ${input.seasonNumber}`,`${input.title.toLowerCase()} season ${input.seasonNumber}`,input.seasonNumber,stamp,stamp));
  if (id !== parent) statements.push(database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,index_number,parent_index_number,state,metadata_revision,created_at,updated_at) VALUES (?,'episode',?,?,?,?,?,'active',1,?,?) ON CONFLICT(id) DO UPDATE SET state='active',updated_at=excluded.updated_at").bind(id,seasonId,`${input.title} S${input.seasonNumber}E${input.episodeNumber}`,`${input.title.toLowerCase()} ${input.seasonNumber} ${input.episodeNumber}`,input.episodeNumber,input.seasonNumber,stamp,stamp));
  statements.push(database.prepare("INSERT INTO external_ids (item_id,provider,external_id,created_at,updated_at) VALUES (?,'tvdb',?,?,?) ON CONFLICT(item_id,provider) DO UPDATE SET external_id=excluded.external_id,updated_at=excluded.updated_at").bind(parent,String(input.tvdbId),stamp,stamp));
  statements.push(database.prepare("INSERT INTO media_sources (id,item_id,provider,provider_key,protocol,display_name,container,seekable,requires_opening,supports_range,available,fingerprint,probe_version,created_at,updated_at) VALUES (?,?,'torbox',?,'https',?,?,1,1,1,1,?,1,?,?) ON CONFLICT(provider,provider_key) DO UPDATE SET item_id=excluded.item_id,display_name=excluded.display_name,container=excluded.container,available=1,updated_at=excluded.updated_at").bind(source,id,`${input.torrentId}:${input.fileId}`,input.fileName || input.title,container,`torbox:${input.torrentId}:${input.fileId}`,stamp,stamp));
  await commitSourceRegistration(database, items, externalIds, statements.slice(0, -1), statements.slice(-1), sources); return id;
}

/** Personal web-download videos: a catalog item with no external IDs. */
export async function registerCustomPlaybackSource(database: D1Database | undefined, input: { webId: number; fileId: number; title: string; fileName: string }) {
  const stamp = new Date().toISOString(); const id = `item_custom_web_${input.webId}_${input.fileId}`; const sourceId = `source_torbox_web_${input.webId}_${input.fileId}`;
  const providerKey = `web:${input.webId}:${input.fileId}`; const fingerprint = `torbox:web:${input.webId}:${input.fileId}`; const container = extension(input.fileName);
  const items: CatalogItemInput[] = [{ id, kind: "movie", preferred_title: input.title, sort_title: input.title.toLowerCase(), state: "active", created_at: stamp, updated_at: stamp }];
  const sources: SourceInput[] = [{ id: sourceId, item_id: id, provider: "torbox", provider_key: providerKey, protocol: "https", display_name: input.fileName, container, available: true, seekable: true, requires_opening: true, supports_range: true, fingerprint }];
  if (cloudSourcesEnabled()) {
    await upsertCloudCatalog(items.map((item) => ({ ...item, preserve_title: false })), []);
    await upsertCloudSources(sources);
    return id;
  }
  if (!database) throw new SourceStorageError();
  await ensureNoviSchema(database);
  const catalog = database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,state,metadata_revision,created_at,updated_at) VALUES (?,'movie',NULL,?,?,'active',1,?,?) ON CONFLICT(id) DO UPDATE SET preferred_title=excluded.preferred_title,sort_title=excluded.sort_title,state='active',updated_at=excluded.updated_at").bind(id, input.title, input.title.toLowerCase(), stamp, stamp);
  const source = database.prepare("INSERT INTO media_sources (id,item_id,provider,provider_key,protocol,display_name,container,seekable,requires_opening,supports_range,available,fingerprint,probe_version,created_at,updated_at) VALUES (?,?,'torbox',?,'https',?,?,1,1,1,1,?,1,?,?) ON CONFLICT(provider,provider_key) DO UPDATE SET item_id=excluded.item_id,display_name=excluded.display_name,container=excluded.container,available=1,updated_at=excluded.updated_at").bind(sourceId, id, providerKey, input.fileName, container, fingerprint, stamp, stamp);
  await commitSourceRegistration(database, items, [], [catalog], [source], sources); return id;
}

export async function registerAudiobookPlaybackSource(database: D1Database, input: { bookId: string; title: string; assetId: string; fileName: string; chapterIndex: number; chapterTitle: string; durationSeconds: number | null }) {
  await ensureNoviSchema(database); const stamp = new Date().toISOString(); const parent = `item_audiobook_${safePart(input.bookId)}`; const id = canonicalAudiobookItemId(input.bookId,input.assetId); const source = `source_audiobook_${safePart(input.assetId)}`;
  const statements = [
    database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,state,metadata_revision,created_at,updated_at) VALUES (?,'audiobook',NULL,?,?, 'active',1,?,?) ON CONFLICT(id) DO UPDATE SET preferred_title=excluded.preferred_title,state='active',updated_at=excluded.updated_at").bind(parent,input.title,input.title.toLowerCase(),stamp,stamp),
    database.prepare("INSERT INTO external_ids (item_id,provider,external_id,created_at,updated_at) VALUES (?,'open-library',?,?,?) ON CONFLICT(item_id,provider) DO UPDATE SET external_id=excluded.external_id,updated_at=excluded.updated_at").bind(parent,input.bookId,stamp,stamp),
    database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,index_number,runtime_seconds,state,metadata_revision,created_at,updated_at) VALUES (?,'chapter',?,?,?,?,?,'active',1,?,?) ON CONFLICT(id) DO UPDATE SET preferred_title=excluded.preferred_title,runtime_seconds=excluded.runtime_seconds,state='active',updated_at=excluded.updated_at").bind(id,parent,input.chapterTitle,`${String(input.chapterIndex).padStart(5,"0")} ${input.chapterTitle.toLowerCase()}`,input.chapterIndex,input.durationSeconds,stamp,stamp),
    database.prepare("INSERT INTO media_sources (id,item_id,provider,provider_key,protocol,display_name,container,duration_seconds,seekable,requires_opening,supports_range,available,fingerprint,probe_version,created_at,updated_at) VALUES (?,?,'local',?,'file',?,?,?,1,0,1,1,?,1,?,?) ON CONFLICT(provider,provider_key) DO UPDATE SET item_id=excluded.item_id,display_name=excluded.display_name,container=excluded.container,duration_seconds=excluded.duration_seconds,available=1,updated_at=excluded.updated_at").bind(source,id,input.assetId,input.fileName,extension(input.fileName),input.durationSeconds,`audiobook:${input.assetId}`,stamp,stamp),
  ];
  await commitSourceRegistration(database, [
    { id: parent, kind: "audiobook", preferred_title: input.title, sort_title: input.title.toLowerCase(), state: "active", created_at: stamp, updated_at: stamp },
    { id, kind: "chapter", parent_id: parent, preferred_title: input.chapterTitle, sort_title: `${String(input.chapterIndex).padStart(5,"0")} ${input.chapterTitle.toLowerCase()}`, index_number: input.chapterIndex, runtime_seconds: input.durationSeconds, state: "active", created_at: stamp, updated_at: stamp },
  ], [{ item_id: parent, provider: "open-library", external_id: input.bookId }], statements.slice(0, -1), statements.slice(-1), [{ id: source, item_id: id, provider: "local", provider_key: input.assetId, protocol: "file", display_name: input.fileName, container: extension(input.fileName), duration_seconds: input.durationSeconds, available: true, fingerprint: `audiobook:${input.assetId}` }]); return id;
}
function extension(value?: string | null) { const match = String(value || "").toLowerCase().match(/\.([a-z0-9]{2,8})$/); return match?.[1] === "m4b" ? "m4a" : match?.[1] || null; }
