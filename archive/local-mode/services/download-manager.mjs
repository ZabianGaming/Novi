import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile, rename, stat, statfs, rm } from "node:fs/promises";
import { join } from "node:path";
import { createExecutionPlan } from "./ffmpeg-planner.mjs";

const RETENTION_MS = 24 * 60 * 60 * 1000;
export class DownloadManager {
  constructor({ directory, probe, spawnProcess, canStart = () => true }) {
    this.directory = directory; this.probe = probe; this.spawnProcess = spawnProcess;
    this.canStart = canStart; this.jobs = new Map(); this.children = new Map(); this.writes = new Map();
  }
  async initialize() {
    await mkdir(this.directory, { recursive: true });
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9-]{36}\.json$/i.test(name)) continue;
      try {
        const job = JSON.parse(await readFile(join(this.directory, name), "utf8"));
        if (job.id !== name.slice(0, -5) || typeof job.owner !== "string") continue;
        if (["preparing", "converting"].includes(job.state)) { job.state = "failed"; job.detail = "Server restarted. Retry this download."; }
        if (job.state === "ready" && !(await stat(this.path(job.id)).catch(() => null))?.size) { job.state = "failed"; job.detail = "The prepared file is unavailable. Retry this download."; }
        this.jobs.set(job.id, job);
      } catch { /* Ignore invalid metadata, never treat it as a filesystem path. */ }
    }
    await this.cleanup();
  }
  path(id) { if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error("Invalid download ID."); return join(this.directory, `${id}.mp4`); }
  list(owner) { return [...this.jobs.values()].filter((job) => job.owner === owner).map(publicJob); }
  get(id, owner) { const job = this.jobs.get(id); return job?.owner === owner ? publicJob(job) : null; }
  async create({ owner, input, fileName }) {
    if (typeof owner !== "string" || !owner || owner.length > 128 || typeof input !== "string" || !input) throw new Error("Invalid export request.");
    const retained = [...this.jobs.values()].filter((job) => ["preparing", "converting", "ready"].includes(job.state));
    if (retained.length >= 10 || retained.filter((job) => job.owner === owner).length >= 3) {
      const error = new Error("Remove prepared downloads before adding more."); error.status = 503; throw error;
    }
    if (!this.canStart() || [...this.jobs.values()].some((job) => ["preparing", "converting"].includes(job.state))) {
      const error = new Error("Another conversion is running. Try again when it finishes."); error.status = 503; throw error;
    }
    const job = { id: randomUUID(), owner, fileName: safeFileName(fileName), state: "preparing", progress: null, size: null, detail: "Inspecting the source file…", createdAt: new Date().toISOString() };
    this.jobs.set(job.id, job); await this.persist(job);
    void this.run(job, input);
    return publicJob(job);
  }
  async run(job, input) {
    try {
      const probe = await this.probe.probe(input);
      if (job.state === "cancelled") return;
      const video = probe.streams.find((stream) => stream.codecType === "video" && !stream.attachment);
      const audioStreams = probe.streams.filter((stream) => stream.codecType === "audio");
      const audio = audioStreams.find((stream) => stream.language === "eng") || audioStreams.find((stream) => stream.default) || audioStreams[0];
      if (!video || !audio) throw new Error("Missing video or audio.");
      // HDR needs a validated tone-map pipeline; avoid silently producing washed-out SDR.
      if (["smpte2084", "arib-std-b67"].includes(video.colorTransfer)) throw new Error("HDR export requires tone mapping.");
      const space = await statfs(this.directory);
      const estimate = Math.max(512 * 1024 * 1024, (probe.duration || 7200) * 5500000 / 8);
      if (space.bavail * space.bsize < estimate + 1024 ** 3) throw new Error("Insufficient server disk space.");
      const copyVideo = video.codecName === "h264" && video.pixelFormat === "yuv420p" && video.level !== null && video.level <= 41 && video.width > 0 && video.width <= 1920 && video.height > 0 && video.height <= 1080;
      const width = Math.max(2, Math.floor(Math.min(video.width || 1920, 1920) / 2) * 2);
      const height = Math.max(2, Math.floor(Math.min(video.height || 1080, 1080) / 2) * 2);
      const copyAudio = audio.codecName === "aac" && audio.channels <= 2;
      const plan = { method: copyVideo && copyAudio ? "remux" : copyVideo ? "audio-transcode" : "video-transcode", format: "mp4", videoCodec: "libx264", audioCodec: "aac", videoStream: video.index, audioStream: audio.index, audioChannels: 2, audioBitRate: 160000, durationSeconds: probe.duration, preset: "veryfast", renditions: [{ id: "download", width, height, bitRate: 5000000 }] };
      const execution = createExecutionPlan(plan, input, this.path(job.id));
      if (!copyVideo) execution.args.splice(execution.args.length - 1, 0, "-r", "30", "-profile:v", "high", "-level:v", "4.1");
      job.state = "converting"; job.detail = copyVideo && copyAudio ? "Packaging compatible video and audio without re-encoding…" : copyVideo ? "Copying compatible video and converting audio…" : "Converting to an iPhone-compatible MP4…";
      await this.persist(job);
      const child = this.spawnProcess(execution); this.children.set(job.id, child);
      let pending = ""; let lastWrite = 0;
      child.stderr?.on("data", (chunk) => {
        pending = (pending + String(chunk)).slice(-4096);
        const values = [...pending.matchAll(/out_time_us=(\d+)/g)];
        if (values.length && probe.duration > 0) job.progress = Math.min(.99, Number(values.at(-1)[1]) / 1000000 / probe.duration);
        if (Date.now() - lastWrite > 2000) { lastWrite = Date.now(); void this.persist(job).catch(() => {}); }
      });
      await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code) => code === 0 ? resolve() : reject(new Error("Conversion failed."))); });
      if (job.state === "cancelled") return;
      const info = await stat(this.path(job.id)); if (job.state === "cancelled") return; if (!info.size) throw new Error("Empty export.");
      job.state = "ready"; job.size = info.size; job.progress = 1; job.detail = "MP4 ready to download.";
    } catch (error) {
      if (job.state !== "cancelled") { job.state = "failed"; job.detail = error?.message === "HDR export requires tone mapping." ? "This HDR source cannot yet be exported safely. Choose an SDR release." : "Could not prepare this file. Retry or choose another source."; }
      await rm(this.path(job.id), { force: true }).catch(() => {});
    } finally { this.children.delete(job.id); await this.persist(job).catch(() => {}); }
  }
  async remove(id, owner) {
    const job = this.jobs.get(id); if (!job || job.owner !== owner) return false;
    const active = ["preparing", "converting"].includes(job.state);
    job.state = "cancelled"; job.detail = "Download cancelled.";
    const child = this.children.get(id); if (child && !child.killed) child.kill("SIGTERM");
    if (!active) await rm(this.path(id), { force: true }).catch(() => {});
    await this.persist(job); return true;
  }
  async cleanup() {
    for (const job of this.jobs.values()) if (Date.now() - Date.parse(job.createdAt) > RETENTION_MS && !this.children.has(job.id)) {
      await rm(this.path(job.id), { force: true }); await rm(join(this.directory, `${job.id}.json`), { force: true }); this.jobs.delete(job.id); this.writes.delete(job.id);
    }
  }
  persist(job) {
    const previous = this.writes.get(job.id) || Promise.resolve();
    const current = previous.catch(() => {}).then(async () => {
      const target = join(this.directory, `${job.id}.json`);
      await writeFile(`${target}.tmp`, JSON.stringify(job)); await rename(`${target}.tmp`, target);
    }); this.writes.set(job.id, current); return current;
  }
  close() { for (const child of this.children.values()) if (!child.killed) child.kill("SIGTERM"); }
}
export function safeFileName(value) { const name = Array.from(String(value || "Novi download")).map((char) => char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? "_" : char).join("").replace(/\.+$/g, "").trim().slice(0, 160); return `${name || "Novi download"}.mp4`; }
function publicJob(job) { const result = { ...job }; delete result.owner; return result; }
