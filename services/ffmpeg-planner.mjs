const METHODS = new Set(["remux", "audio-transcode", "video-transcode"]);
const VIDEO_CODECS = new Set(["copy", "libx264", "libx265", "h264_nvenc", "hevc_nvenc", "h264_qsv", "hevc_qsv", "h264_amf", "hevc_amf", "h264_videotoolbox", "hevc_videotoolbox"]);
const AUDIO_CODECS = new Set(["copy", "aac", "libopus"]);
const FORMATS = new Set(["hls", "mp4", "matroska", "mpegts"]);

export function createExecutionPlan(plan, input, output) {
  if (!plan || !METHODS.has(plan.method) || typeof input !== "string" || !input || typeof output !== "string" || !output) throw new TypeError("Invalid execution plan.");
  const videoCodec = plan.method === "remux" || plan.method === "audio-transcode" ? "copy" : validate(VIDEO_CODECS, plan.videoCodec || "libx264", "video codec");
  const audioCodec = plan.method === "remux" ? "copy" : validate(AUDIO_CODECS, plan.audioCodec || "aac", "audio codec");
  const format = validate(FORMATS, plan.format || "hls", "output format");
  const args = ["-hide_banner", "-nostdin", "-y", "-i", input, "-map", `0:v:${integer(plan.videoStream ?? 0)}`, "-map", `0:a:${integer(plan.audioStream ?? 0)}`, "-c:v", videoCodec, "-c:a", audioCodec];
  if (videoCodec !== "copy") args.push("-preset", preset(plan.preset), "-b:v", `${bitrate(plan.videoBitRate, 8_000_000)}`);
  if (audioCodec !== "copy") args.push("-b:a", `${bitrate(plan.audioBitRate, 192_000)}`, "-ac", `${integer(plan.audioChannels ?? 2, 1, 8)}`);
  if (plan.subtitleAction === "burn-in") throw new TypeError("Burn-in requires a separately validated filter plan.");
  if (format === "hls") args.push("-f", "hls", "-hls_time", `${integer(plan.segmentSeconds ?? 6, 2, 10)}`, "-hls_playlist_type", "vod"); else args.push("-f", format);
  args.push(output); return { version: 1, method: plan.method, args, input, output, videoCodec, audioCodec, format };
}
function validate(values, value, label) { if (!values.has(value)) throw new TypeError(`Unsupported ${label}.`); return value; }
function integer(value, min = 0, max = 32) { const number = Number(value); if (!Number.isSafeInteger(number) || number < min || number > max) throw new TypeError("Invalid integer plan value."); return number; }
function bitrate(value, fallback) { const number = Number(value ?? fallback); if (!Number.isSafeInteger(number) || number < 32_000 || number > 100_000_000) throw new TypeError("Invalid bitrate plan value."); return number; }
function preset(value) { return ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"].includes(value) ? value : "veryfast"; }
