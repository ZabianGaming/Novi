import { decidePlayback, type MediaSourceCapability, type PlaybackDecision } from "../playback/capabilities.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { getRuntimeBindings } from "../runtime.ts";

interface AssetRow { fileName: string | null; container: string | null }
interface StreamRow { index: number; codecType: string; codecName: string; profile: string | null; level: number | null; bitRate: number | null; sampleRate: number | null; channels: number | null; width: number | null; height: number | null; pixelFormat: string | null; frameRate: number | null; colorTransfer: string | null; language: string | null; title: string | null; isDefault: number; forced: number; hearingImpaired: number }

export async function localAssetPlaybackDecision(assetId: string): Promise<PlaybackDecision | null> {
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) return null;
  const database = getRuntimeBindings().DB;
  if (!database) return null;
  await ensureNoviSchema(database);
  const asset = await database.prepare("SELECT f.file_name AS fileName, a.container FROM media_assets a LEFT JOIN media_files f ON f.asset_id = a.id WHERE a.id = ? AND a.state = 'stored' LIMIT 1").bind(assetId).first<AssetRow>();
  if (!asset) return null;
  const rows = await database.prepare("SELECT stream_index AS `index`, codec_type AS codecType, codec_name AS codecName, profile, level, bit_rate AS bitRate, sample_rate AS sampleRate, channels, width, height, pixel_format AS pixelFormat, frame_rate AS frameRate, color_transfer AS colorTransfer, language, title, disposition_default AS isDefault, disposition_forced AS forced, disposition_hearing_impaired AS hearingImpaired FROM media_streams WHERE asset_id = ? ORDER BY stream_index").bind(assetId).all<StreamRow>();
  const source: MediaSourceCapability = { container: asset.container, fileName: asset.fileName, streams: rows.results.map((stream) => ({ ...stream, default: Boolean(stream.isDefault), forced: Boolean(stream.forced), hearingImpaired: Boolean(stream.hearingImpaired) })) };
  return decidePlayback(source);
}

export async function localAssetPrefersCompatibleDelivery(assetId: string) {
  const decision = await localAssetPlaybackDecision(assetId);
  return decision ? decision.method !== "direct-play" : false;
}
