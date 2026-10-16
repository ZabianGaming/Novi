import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);

export const PROBE_VERSION = 2;
export class MediaProbe {
  constructor(command = process.env.NOVI_FFPROBE_PATH?.trim() || "ffprobe") { this.command = command; }
  async probe(input, { signal } = {}) {
    if (typeof input !== "string" || !input || input.includes("\0")) throw new TypeError("A valid probe input is required.");
    const { stdout } = await exec(this.command, ["-v", "error", "-show_streams", "-show_format", "-show_chapters", "-of", "json", input], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, signal });
    return normalizeProbe(JSON.parse(stdout));
  }
}

export function normalizeProbe(probe) {
  return { probeVersion: PROBE_VERSION, duration: number(probe.format?.duration), bitRate: number(probe.format?.bit_rate), format: text(probe.format?.format_name), size: number(probe.format?.size),
    streams: (probe.streams || []).map((stream) => ({ index: Number(stream.index), codecName: text(stream.codec_name) || "unknown", codecType: text(stream.codec_type) || "data", profile: text(stream.profile), level: number(stream.level), bitRate: number(stream.bit_rate), bitDepth: number(stream.bits_per_raw_sample || stream.bits_per_sample), sampleRate: number(stream.sample_rate), channels: number(stream.channels), channelLayout: text(stream.channel_layout), width: number(stream.width), height: number(stream.height), pixelFormat: text(stream.pix_fmt), frameRate: rational(stream.avg_frame_rate || stream.r_frame_rate), colorTransfer: text(stream.color_transfer), dolbyVisionProfile: number((stream.side_data_list || []).find(entry => /dovi/i.test(entry.side_data_type || ""))?.dv_profile), dolbyVisionCompatibilityId: number((stream.side_data_list || []).find(entry => /dovi/i.test(entry.side_data_type || ""))?.dv_bl_signal_compatibility_id), colorPrimaries: text(stream.color_primaries), colorSpace: text(stream.color_space), chromaLocation: text(stream.chroma_location), fieldOrder: text(stream.field_order), sampleAspectRatio: text(stream.sample_aspect_ratio), codecTag: text(stream.codec_tag_string), language: text(stream.tags?.language)?.toLowerCase() || null, title: text(stream.tags?.title), default: Boolean(stream.disposition?.default), forced: Boolean(stream.disposition?.forced), hearingImpaired: Boolean(stream.disposition?.hearing_impaired), attachment: stream.codec_type === "attachment", disposition: stream.disposition && typeof stream.disposition === "object" ? stream.disposition : {} })),
    chapters: (probe.chapters || []).map(({ id, start_time, end_time, tags }) => ({ id: Number(id) || 0, start: Number(start_time) || 0, end: Number(end_time) || 0, title: text(tags?.title) })) };
}
function number(value) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null; }
function text(value) { return typeof value === "string" && value ? value : null; }
function rational(value) { if (typeof value !== "string") return number(value); const [a, b = "1"] = value.split("/"); return Number(b) ? Number(a) / Number(b) : null; }
