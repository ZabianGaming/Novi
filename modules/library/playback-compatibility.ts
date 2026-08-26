import { isBrowserCompatibleName } from "../acquisition/playback-profile.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { getRuntimeBindings } from "../runtime.ts";

const INCOMPATIBLE_CONTAINER = /\b(?:matroska|webm|avi)\b/i;
const INCOMPATIBLE_VIDEO_CODECS = new Set(["hevc", "h265", "x265", "av1", "mpeg4", "msmpeg4v3"]);
const INCOMPATIBLE_AUDIO_CODECS = new Set(["eac3", "ac3", "truehd", "dts", "dts_hd_ma", "flac", "opus"]);

interface AssetRow { fileName: string | null; container: string | null }
interface StreamRow { codecType: string; codecName: string }

export async function localAssetPrefersCompatibleDelivery(assetId: string) {
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) return false;
  const database = getRuntimeBindings().DB;
  if (!database) return false;
  await ensureNoviSchema(database);
  const asset = await database.prepare("SELECT f.file_name AS fileName, a.container FROM media_assets a LEFT JOIN media_files f ON f.asset_id = a.id WHERE a.id = ? AND a.state = 'stored' LIMIT 1").bind(assetId).first<AssetRow>();
  if (!asset) return false;
  if (asset.fileName && !isBrowserCompatibleName(asset.fileName)) return true;
  if (asset.container && INCOMPATIBLE_CONTAINER.test(asset.container)) return true;
  const streams = await database.prepare("SELECT codec_type AS codecType, codec_name AS codecName FROM media_streams WHERE asset_id = ?").bind(assetId).all<StreamRow>();
  return streams.results.some((stream) => {
    const codec = stream.codecName.toLowerCase();
    if (stream.codecType === "video") return INCOMPATIBLE_VIDEO_CODECS.has(codec);
    if (stream.codecType === "audio") return INCOMPATIBLE_AUDIO_CODECS.has(codec);
    return false;
  });
}
