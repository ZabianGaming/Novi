import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);

export class WorkerCapabilities {
  constructor(ffmpeg = process.env.NOVI_FFMPEG_PATH?.trim() || "ffmpeg", ffprobe = process.env.NOVI_FFPROBE_PATH?.trim() || "ffprobe") { this.ffmpeg = ffmpeg; this.ffprobe = ffprobe; this.cached = null; }
  async inspect(force = false) {
    if (this.cached && !force) return this.cached;
    const checkedAt = new Date().toISOString();
    const [ffmpegVersion, ffprobeVersion, accelerators, encoders, filters] = await Promise.all([firstLine(this.ffmpeg, ["-version"]), firstLine(this.ffprobe, ["-version"]), output(this.ffmpeg, ["-hide_banner", "-hwaccels"]), output(this.ffmpeg, ["-hide_banner", "-encoders"]), output(this.ffmpeg, ["-hide_banner", "-filters"])]);
    const hardware = ["cuda", "qsv", "vaapi", "videotoolbox", "amf", "d3d11va", "d3d12va"].filter((name) => accelerators.toLowerCase().includes(name));
    this.cached = { checkedAt, ready: Boolean(ffmpegVersion && ffprobeVersion), ffmpegVersion, ffprobeVersion, hardware, encoders: ["h264_nvenc", "hevc_nvenc", "h264_qsv", "hevc_qsv", "h264_amf", "hevc_amf", "h264_videotoolbox", "hevc_videotoolbox", "libx264", "libx265", "aac"].filter((name) => encoders.includes(name)), toneMapping: ["tonemap", "tonemap_opencl", "tonemap_vaapi"].filter((name) => filters.includes(name)) };
    return this.cached;
  }
}
async function output(command, args) { try { const result = await exec(command, args, { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }); return `${result.stdout || ""}\n${result.stderr || ""}`; } catch { return ""; } }
async function firstLine(command, args) { return (await output(command, args)).split(/\r?\n/).find(Boolean) || null; }
