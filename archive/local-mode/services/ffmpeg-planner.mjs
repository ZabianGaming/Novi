const METHODS = new Set(["remux", "audio-transcode", "video-transcode"]);
const VIDEO_CODECS = new Set(["copy", "libx264", "libx265", "h264_nvenc", "hevc_nvenc", "h264_qsv", "hevc_qsv", "h264_amf", "hevc_amf", "h264_videotoolbox", "hevc_videotoolbox"]);
const AUDIO_CODECS = new Set(["copy", "aac", "libopus"]);
const FORMATS = new Set(["hls", "mp4", "matroska", "mpegts"]);

export function createExecutionPlan(plan, input, output) {
  if (!plan || !METHODS.has(plan.method) || typeof input !== "string" || !input || typeof output !== "string" || !output) throw new TypeError("Invalid execution plan.");
  // FFmpeg's HLS muxer resolves init files using slash-separated paths even
  // on Windows. Backslashes can put init.mp4 in the process working directory.
  if (process.platform === "win32") output = output.replaceAll("\\", "/");
  const videoCodec = plan.method === "remux" || plan.method === "audio-transcode" ? "copy" : validate(VIDEO_CODECS, plan.videoCodec || "libx264", "video codec");
  const audioCodec = plan.method === "remux" ? "copy" : validate(AUDIO_CODECS, plan.audioCodec || "aac", "audio codec");
  const format = validate(FORMATS, plan.format || "hls", "output format");
  // Safari can decode HEVC, but only in fragmented MP4 HLS, not MPEG-TS.
  const fragmented = format === "hls" && videoCodec === "copy" && ["hevc", "h265"].includes(plan.sourceVideoCodec);
  const renditions = validateRenditions(plan.renditions);
  const segmentSeconds = integer(plan.segmentSeconds ?? 6, 2, 10);
  const durationSeconds = typeof plan.durationSeconds === "number" && Number.isFinite(plan.durationSeconds) && plan.durationSeconds > 0 && plan.durationSeconds <= 7 * 24 * 3600 ? plan.durationSeconds : null;
  const onDemand = format === "hls" && plan.method === "video-transcode" && videoCodec !== "copy" && durationSeconds !== null;
  if (format === "hls" && plan.method === "video-transcode" && renditions.length > 1) return { ...adaptiveHlsPlan(plan, input, output, videoCodec, audioCodec, renditions), durationSeconds, segmentSeconds, onDemand };
  const args = ["-hide_banner", "-nostdin", "-y", "-i", input, "-map", `0:${integer(plan.videoStream ?? 0)}`, "-map", `0:${integer(plan.audioStream ?? 1)}`, "-c:v", videoCodec, "-c:a", audioCodec];
  if (videoCodec !== "copy") { const rendition = renditions[0]; const limit = rendition?.bitRate ?? bitrate(plan.videoBitRate, 8_000_000); args.push("-preset", preset(plan.preset), "-crf", "21", "-maxrate", `${limit}`, "-bufsize", `${limit * 2}`, "-pix_fmt", "yuv420p"); if (rendition) args.push("-vf", `scale=${rendition.width}:${rendition.height}:force_original_aspect_ratio=decrease${format === "mp4" ? ":force_divisible_by=2" : ""}`); if (format === "hls") args.push("-force_key_frames", `expr:gte(t,n_forced*${segmentSeconds})`, "-sc_threshold", "0"); }
  if (audioCodec !== "copy") args.push("-b:a", `${bitrate(plan.audioBitRate, 192_000)}`, "-ac", `${integer(plan.audioChannels ?? 2, 1, 8)}`);
  if (plan.subtitleAction === "burn-in") throw new TypeError("Burn-in requires a separately validated filter plan.");
  // EVENT is the encoder's internal progress manifest. For known-duration
  // video conversions the worker serves a fixed VOD timeline to viewers.
  if (fragmented) args.push("-tag:v", "hvc1", "-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4");
  if (format === "hls") args.push("-f", "hls", "-hls_time", `${segmentSeconds}`, "-hls_playlist_type", "event", "-hls_flags", "independent_segments+temp_file", "-hls_segment_filename", output.replace(/index\.m3u8$/i, `segment-%05d.${fragmented ? "m4s" : "ts"}`)); else args.push("-f", format);
  if (format === "mp4") args.push("-movflags", "+faststart", "-progress", "pipe:2", "-nostats");
  args.push(output); return { version: 1, method: plan.method, args, input, output, videoCodec, audioCodec, format, durationSeconds, segmentSeconds, onDemand };
}
function adaptiveHlsPlan(plan, input, output, videoCodec, audioCodec, renditions) {
  if (!output.includes("%v")) throw new TypeError("Adaptive HLS output must contain a rendition placeholder.");
  const videoStream = integer(plan.videoStream ?? 0); const audioStream = integer(plan.audioStream ?? 1); const args = ["-hide_banner", "-nostdin", "-y", "-i", input];
  for (const [index, rendition] of renditions.entries()) {
    args.push("-map", `0:${videoStream}`, "-map", `0:${audioStream}`, `-c:v:${index}`, videoCodec, `-preset:v:${index}`, preset(plan.preset), `-crf:v:${index}`, "21", `-maxrate:v:${index}`, `${rendition.bitRate}`, `-bufsize:v:${index}`, `${rendition.bitRate * 2}`, `-pix_fmt:v:${index}`, "yuv420p", `-force_key_frames:v:${index}`, `expr:gte(t,n_forced*${integer(plan.segmentSeconds ?? 6, 2, 10)})`, `-sc_threshold:v:${index}`, "0", `-filter:v:${index}`, `scale=${rendition.width}:${rendition.height}:force_original_aspect_ratio=decrease`, `-c:a:${index}`, audioCodec);
    if (audioCodec !== "copy") args.push(`-b:a:${index}`, `${bitrate(plan.audioBitRate, 192_000)}`, `-ac:a:${index}`, `${integer(plan.audioChannels ?? 2, 1, 8)}`);
  }
  const map = renditions.map((rendition, index) => `v:${index},a:${index},name:${rendition.id}`).join(" ");
  args.push("-f", "hls", "-hls_time", `${integer(plan.segmentSeconds ?? 6, 2, 10)}`, "-hls_playlist_type", "event", "-hls_flags", "independent_segments+temp_file", "-var_stream_map", map, "-hls_segment_filename", output.replace(/index\.m3u8$/i, "segment-%05d.ts"), output);
  return { version: 1, method: plan.method, args, input, output, videoCodec, audioCodec, format: "hls", renditions };
}
function validateRenditions(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 4) throw new TypeError("Invalid rendition plan.");
  return value.map((entry) => { if (!entry || !/^[a-z0-9_-]{1,32}$/i.test(entry.id)) throw new TypeError("Invalid rendition ID."); const width = integer(entry.width, 2, 7680); const height = integer(entry.height, 2, 4320); if (width % 2 || height % 2) throw new TypeError("Rendition dimensions must be even."); return { id: entry.id, width, height, bitRate: bitrate(entry.bitRate, 4_000_000) }; });
}
function validate(values, value, label) { if (!values.has(value)) throw new TypeError(`Unsupported ${label}.`); return value; }
function integer(value, min = 0, max = 32) { const number = Number(value); if (!Number.isSafeInteger(number) || number < min || number > max) throw new TypeError("Invalid integer plan value."); return number; }
function bitrate(value, fallback) { const number = Number(value ?? fallback); if (!Number.isSafeInteger(number) || number < 32_000 || number > 100_000_000) throw new TypeError("Invalid bitrate plan value."); return number; }
function preset(value) { return ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"].includes(value) ? value : "veryfast"; }
