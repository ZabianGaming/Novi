import { LocalLibraryClient, type LocalDiscoveryMatch } from "./client";
import { getLocalLibraryConfiguration } from "./config";
import { ensureNoviSchema } from "../persistence";
import { getRuntimeBindings } from "../runtime";
import { getLibrarySettings } from "./settings";
import { upsertCanonicalAsset } from "../media-items/backfill";

export interface LocalDiscoveryInput {
  tvdbId: number;
  mediaType: "movie" | "series";
  title: string;
  year?: string | null;
  season?: number | null;
  episode?: number | null;
  absoluteEpisode?: number | null;
  episodeMap?: Array<{ seasonNumber: number; episodeNumber: number; absoluteNumber: number | null }>;
}

export interface DiscoveredLocalAsset { id: string; scope: string; seasonNumber: number | null; episodeNumber: number | null }

/**
 * Scan only through the isolated worker, then register verified matches in the
 * ordinary asset tables. From this point onward playback uses the same local
 * path as a file imported by Novi.
 */
export async function discoverLocalAssets(input: LocalDiscoveryInput, options: { cachedOnly?: boolean } = {}): Promise<DiscoveredLocalAsset[]> {
  const database = getRuntimeBindings().DB;
  if (!database || !getLocalLibraryConfiguration().configured) return [];
  await ensureNoviSchema(database);
  const { layout } = await getLibrarySettings();
  const response = await new LocalLibraryClient().discover({ ...input, base: layout[input.mediaType].base, cachedOnly: options.cachedOnly });
  const now = new Date().toISOString();
  const adopted: DiscoveredLocalAsset[] = [];
  for (const match of response.matches) {
    const identity = assetIdentity(input, match);
    if (!identity) continue;
    const statements: D1PreparedStatement[] = [
      database.prepare("INSERT INTO media_assets (id, tvdb_id, media_type, scope, state, duration, container, checksum, acquisition_id, season_number, episode_number, audio_tier, verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'stored', ?, ?, NULL, NULL, ?, ?, 0, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET tvdb_id = excluded.tvdb_id, media_type = excluded.media_type, scope = excluded.scope, state = 'stored', duration = excluded.duration, container = excluded.container, season_number = excluded.season_number, episode_number = excluded.episode_number, verified_at = excluded.verified_at, updated_at = excluded.updated_at").bind(match.id, input.tvdbId, input.mediaType, identity.scope, match.probe.duration, match.probe.format, identity.seasonNumber, identity.episodeNumber, now, now, now),
      database.prepare("INSERT INTO media_files (id, asset_id, storage_kind, storage_key, file_name, size, media_type, created_at) VALUES (?, ?, 'local', ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET storage_key = excluded.storage_key, file_name = excluded.file_name, size = excluded.size, media_type = excluded.media_type").bind(`${match.id}:file`, match.id, match.relativePath, match.fileName, match.size, match.contentType, now),
      database.prepare("DELETE FROM media_streams WHERE asset_id = ?").bind(match.id),
      ...match.probe.streams.map((stream) => database.prepare("INSERT INTO media_streams (id, asset_id, stream_index, codec_type, codec_name, profile, level, bit_rate, sample_rate, channels, channel_layout, width, height, pixel_format, frame_rate, color_transfer, language, title, disposition_default, disposition_forced, disposition_hearing_impaired) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(`${match.id}:${stream.index}`, match.id, stream.index, stream.codecType, stream.codecName, stream.profile, stream.level ?? null, stream.bitRate ?? null, stream.sampleRate ?? null, stream.channels, stream.channelLayout, stream.width, stream.height, stream.pixelFormat ?? null, stream.frameRate ?? null, stream.colorTransfer ?? null, stream.language ?? null, stream.title ?? null, stream.default ? 1 : 0, stream.forced ? 1 : 0, stream.hearingImpaired ? 1 : 0)),
    ];
    await database.batch(statements);
    await upsertCanonicalAsset(database, match.id);
    adopted.push({ id: match.id, ...identity });
  }
  return adopted;
}

function assetIdentity(input: LocalDiscoveryInput, match: LocalDiscoveryMatch) {
  if (input.mediaType === "movie") return { scope: "title", seasonNumber: null, episodeNumber: null };
  let seasonNumber = match.seasonNumber; let episodeNumber = match.episodeNumber;
  if ((seasonNumber === null || episodeNumber === null) && match.absoluteEpisode !== null) {
    const mapped = input.episodeMap?.find((episode) => episode.absoluteNumber === match.absoluteEpisode);
    if (mapped) { seasonNumber = mapped.seasonNumber; episodeNumber = mapped.episodeNumber; }
    else if (match.absoluteEpisode === input.absoluteEpisode && input.season !== null && input.season !== undefined && input.episode !== null && input.episode !== undefined) { seasonNumber = input.season; episodeNumber = input.episode; }
  }
  if (seasonNumber === null || episodeNumber === null) return null;
  return { scope: `season ${seasonNumber}, episode ${episodeNumber}`, seasonNumber, episodeNumber };
}
