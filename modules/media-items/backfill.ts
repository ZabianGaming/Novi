import { ensureNoviSchema } from "../persistence.ts";
import { cloudCatalogEnabled, type CatalogItemInput } from "./cloud-catalog.ts";
import { cloudSourcesEnabled, commitSourceRegistration, sourceByProviderKey, type SourceInput, type StreamRecord } from "../media-sources/cloud-store.ts";
import { acquisitionRecord, cloudQueueEnabled } from "../acquisition/cloud-queue.ts";

interface LegacyAssetRow {
  id: string; acquisitionId: string | null; tvdbId: number; mediaType: "movie" | "series"; state: string; duration: number | null; container: string | null;
  checksum: string | null; seasonNumber: number | null; episodeNumber: number | null; title: string | null; year: string | null;
}
interface LegacyFileRow { id: string; assetId: string; storageKind: string; fileName: string; size: number | null }

const CURSOR_KEY = "architecture.canonical-backfill.cursor";

function safePart(value: string | number) { return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "unknown"; }
function titleItemId(row: LegacyAssetRow) { return `item_${row.mediaType}_tvdb_${row.tvdbId}`; }
function assetItemId(row: LegacyAssetRow) {
  return row.mediaType === "series" && row.seasonNumber != null && row.episodeNumber != null
    ? `${titleItemId(row)}_s${row.seasonNumber}_e${row.episodeNumber}`
    : titleItemId(row);
}
function sourceFor(fileId: string) { return `source_local_${safePart(fileId)}`; }

export interface BackfillResult { processed: number; cursor: string | null; complete: boolean }

export async function backfillCanonicalLibrary(database: D1Database, batchSize = 100): Promise<BackfillResult> {
  await ensureNoviSchema(database);
  const cursorKey = cloudSourcesEnabled() ? `${CURSOR_KEY}.sources.supabase` : cloudCatalogEnabled() ? `${CURSOR_KEY}.supabase` : CURSOR_KEY;
  const cursorRow = await database.prepare("SELECT value FROM server_settings WHERE key = ?").bind(cursorKey).first<{ value: string }>();
  const cursor = cursorRow?.value ?? "";
  const assets = await database.prepare(`SELECT a.id, a.acquisition_id AS acquisitionId, a.tvdb_id AS tvdbId, a.media_type AS mediaType, a.state, a.duration, a.container, a.checksum,
      a.season_number AS seasonNumber, a.episode_number AS episodeNumber, q.title, NULL AS year
    FROM media_assets a LEFT JOIN acquisitions q ON q.id = a.acquisition_id WHERE a.id > ? ORDER BY a.id LIMIT ?`).bind(cursor, Math.max(1, Math.min(500, batchSize))).all<LegacyAssetRow>();
  if (!assets.results.length) return { processed: 0, cursor: cursor || null, complete: true };

  for (const asset of assets.results) await backfillAsset(database, asset);
  const nextCursor = assets.results.at(-1)!.id;
  const stamp = new Date().toISOString();
  await database.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(cursorKey, nextCursor, stamp).run();
  return { processed: assets.results.length, cursor: nextCursor, complete: assets.results.length < batchSize };
}

export async function upsertCanonicalAsset(database: D1Database, assetId: string) {
  await ensureNoviSchema(database);
  const asset = await database.prepare(`SELECT a.id, a.acquisition_id AS acquisitionId, a.tvdb_id AS tvdbId, a.media_type AS mediaType, a.state, a.duration, a.container, a.checksum,
      a.season_number AS seasonNumber, a.episode_number AS episodeNumber, q.title, NULL AS year
    FROM media_assets a LEFT JOIN acquisitions q ON q.id = a.acquisition_id WHERE a.id = ?`).bind(assetId).first<LegacyAssetRow>();
  if (!asset) return false; await backfillAsset(database, asset); return true;
}

export async function canonicalConsistency(database: D1Database) {
  await ensureNoviSchema(database);
  const legacy = await database.prepare("SELECT count(*) AS count FROM media_assets WHERE state = 'stored'").first<{ count: number }>();
  if (cloudSourcesEnabled()) {
    const assets = (await database.prepare("SELECT id FROM media_assets WHERE state='stored'").all<{ id: string }>()).results;
    let canonicalStored = 0;
    for (const asset of assets) if (await sourceByProviderKey(database, "local", asset.id)) canonicalStored++;
    return { legacyStored: Number(legacy?.count ?? 0), canonicalStored, unprojected: assets.length - canonicalStored, consistent: canonicalStored === assets.length };
  }
  const canonical = await database.prepare("SELECT count(DISTINCT f.asset_id) AS count FROM media_files f INNER JOIN media_sources s ON s.id = f.source_id WHERE s.available = 1").first<{ count: number }>();
  const unprojected = await database.prepare("SELECT count(*) AS count FROM media_assets a WHERE a.state = 'stored' AND NOT EXISTS (SELECT 1 FROM media_files f INNER JOIN media_sources s ON s.id=f.source_id WHERE f.asset_id=a.id AND s.available=1)").first<{ count: number }>();
  return { legacyStored: Number(legacy?.count ?? 0), canonicalStored: Number(canonical?.count ?? 0), unprojected: Number(unprojected?.count ?? 0), consistent: Number(unprojected?.count ?? 0) === 0 };
}

async function backfillAsset(database: D1Database, asset: LegacyAssetRow) {
  if (cloudQueueEnabled() && asset.acquisitionId) { const title = (await acquisitionRecord(database, asset.acquisitionId))?.title; asset.title = typeof title === "string" ? title : null; }
  const stamp = new Date().toISOString();
  const parentId = titleItemId(asset);
  const itemId = assetItemId(asset);
  const seasonId = itemId !== parentId ? `${parentId}_season_${asset.seasonNumber}` : null;
  const title = asset.title?.trim() || `TVDB ${asset.tvdbId}`;
  const parentKind = asset.mediaType === "series" ? "series" : "movie";
  const itemKind = itemId === parentId ? parentKind : "episode";
  const statements: D1PreparedStatement[] = [];

  statements.push(database.prepare(`INSERT INTO library_items (id, kind, parent_id, preferred_title, sort_title, year, index_number, parent_index_number, runtime_seconds, state, metadata_revision, created_at, updated_at)
    VALUES (?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, runtime_seconds=coalesce(excluded.runtime_seconds, library_items.runtime_seconds), updated_at=excluded.updated_at`)
    .bind(parentId, parentKind, title, title.toLocaleLowerCase(), asset.year ? Number(asset.year) || null : null, itemId === parentId ? asset.duration : null, asset.state === "stored" ? "active" : "unavailable", stamp, stamp));
  if (seasonId) statements.push(database.prepare(`INSERT INTO library_items (id, kind, parent_id, preferred_title, sort_title, year, index_number, parent_index_number, runtime_seconds, state, metadata_revision, created_at, updated_at)
    VALUES (?, 'season', ?, ?, ?, ?, ?, NULL, NULL, ?, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, preferred_title=excluded.preferred_title, sort_title=excluded.sort_title, state=excluded.state, updated_at=excluded.updated_at`)
    .bind(seasonId, parentId, `Season ${asset.seasonNumber}`, `${title.toLocaleLowerCase()} season ${asset.seasonNumber}`, asset.year ? Number(asset.year) || null : null, asset.seasonNumber, asset.state === "stored" ? "active" : "unavailable", stamp, stamp));
  if (itemId !== parentId) statements.push(database.prepare(`INSERT INTO library_items (id, kind, parent_id, preferred_title, sort_title, year, index_number, parent_index_number, runtime_seconds, state, metadata_revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, runtime_seconds=coalesce(excluded.runtime_seconds, library_items.runtime_seconds), updated_at=excluded.updated_at`)
    .bind(itemId, itemKind, seasonId, `${title} S${asset.seasonNumber}E${asset.episodeNumber}`, `${title.toLocaleLowerCase()} ${asset.seasonNumber} ${asset.episodeNumber}`, asset.year ? Number(asset.year) || null : null, asset.episodeNumber, asset.seasonNumber, asset.duration, asset.state === "stored" ? "active" : "unavailable", stamp, stamp));
  statements.push(database.prepare("INSERT INTO external_ids (item_id, provider, external_id, created_at, updated_at) VALUES (?, 'tvdb', ?, ?, ?) ON CONFLICT(item_id, provider) DO UPDATE SET external_id=excluded.external_id, updated_at=excluded.updated_at").bind(parentId, String(asset.tvdbId), stamp, stamp));
  const catalogStatementCount = statements.length;
  const cloudSources: SourceInput[] = [];
  const links: D1PreparedStatement[] = [];
  const sourceStreams: StreamRecord[] = [];

  const files = await database.prepare("SELECT id, asset_id AS assetId, storage_kind AS storageKind, file_name AS fileName, size FROM media_files WHERE asset_id = ? ORDER BY id").bind(asset.id).all<LegacyFileRow>();
  for (const file of files.results) {
    const sourceId = sourceFor(file.id);
    const fingerprint = asset.checksum || `${file.id}:${file.size ?? 0}`;
    cloudSources.push({ id: sourceId, item_id: itemId, provider: "local", provider_key: file.assetId, protocol: "file", display_name: file.fileName, container: asset.container, size: file.size, duration_seconds: asset.duration, available: asset.state === "stored", fingerprint });
    statements.push(database.prepare(`INSERT INTO media_sources (id, item_id, provider, provider_key, protocol, display_name, container, size, duration_seconds, overall_bit_rate, seekable, requires_opening, supports_range, available, fingerprint, probe_version, created_at, updated_at)
      VALUES (?, ?, 'local', ?, 'file', ?, ?, ?, ?, NULL, 1, 0, 1, ?, ?, 1, ?, ?) ON CONFLICT(provider, provider_key) DO UPDATE SET item_id=excluded.item_id, display_name=excluded.display_name, container=excluded.container, size=excluded.size, duration_seconds=excluded.duration_seconds, available=excluded.available, fingerprint=excluded.fingerprint, updated_at=excluded.updated_at`)
      .bind(sourceId, itemId, file.assetId, file.fileName, asset.container, file.size, asset.duration, asset.state === "stored" ? 1 : 0, fingerprint, stamp, stamp));
    links.push(database.prepare("UPDATE media_files SET source_id = ? WHERE id = ?").bind(sourceId, file.id));
    links.push(database.prepare("UPDATE media_streams SET source_id = ? WHERE asset_id = ?").bind(sourceId, asset.id));
    if (cloudSourcesEnabled()) sourceStreams.push(...(await database.prepare("SELECT * FROM media_streams WHERE asset_id=?").bind(asset.id).all<StreamRecord>()).results.map(({ asset_id, ...stream }) => { void asset_id; return { ...stream, source_id: sourceId }; }));
  }
  const state = asset.state === "stored" ? "active" as const : "unavailable" as const;
  const common = { ...(asset.year && Number(asset.year) ? { year: Number(asset.year) } : {}), state, created_at: stamp, updated_at: stamp };
  const items: CatalogItemInput[] = [{ ...common, id: parentId, kind: parentKind, preferred_title: title, sort_title: title.toLocaleLowerCase(), ...(itemId === parentId && asset.duration != null ? { runtime_seconds: asset.duration } : {}) }];
  if (seasonId) items.push({ ...common, id: seasonId, kind: "season", parent_id: parentId, preferred_title: `Season ${asset.seasonNumber}`, sort_title: `${title.toLocaleLowerCase()} season ${asset.seasonNumber}`, index_number: asset.seasonNumber });
  if (itemId !== parentId) items.push({ ...common, id: itemId, kind: itemKind, parent_id: seasonId, preferred_title: `${title} S${asset.seasonNumber}E${asset.episodeNumber}`, sort_title: `${title.toLocaleLowerCase()} ${asset.seasonNumber} ${asset.episodeNumber}`, index_number: asset.episodeNumber, parent_index_number: asset.seasonNumber, ...(asset.duration != null ? { runtime_seconds: asset.duration } : {}) });
  await commitSourceRegistration(database, items, [{ item_id: parentId, provider: "tvdb", external_id: String(asset.tvdbId), created_at: stamp, updated_at: stamp }], statements.slice(0, catalogStatementCount), statements.slice(catalogStatementCount), cloudSources, links, cloudSourcesEnabled() ? sourceStreams : null);
}
