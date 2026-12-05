import { randomUUID } from "node:crypto";

export class TranscodeManager {
  constructor({ maximumWeight = 4, idleMs = 30_000, spawnProcess = null } = {}) { this.maximumWeight = maximumWeight; this.idleMs = idleMs; this.spawnProcess = spawnProcess; this.jobs = new Map(); }
  subscribe(signature, sessionId, executionPlan, weight = 1) {
    if (!/^[a-f0-9]{32,128}$/i.test(signature) || !sessionId) throw new TypeError("Invalid transcode subscription.");
    let job = this.jobs.get(signature);
    if (!job) { if (this.activeWeight() + weight > this.maximumWeight) throw new TranscodeAdmissionError(); job = { id: `transcode_${randomUUID().replaceAll("-", "")}`, signature, executionPlan, weight, state: "planned", subscribers: new Set(), requests: 0, lastActiveAt: Date.now(), diagnostics: [], child: null, exitCode: null }; this.jobs.set(signature, job); this.start(job); }
    job.subscribers.add(sessionId); job.lastActiveAt = Date.now(); return snapshot(job);
  }
  release(signature, sessionId) { const job = this.jobs.get(signature); if (!job) return false; job.subscribers.delete(sessionId); job.lastActiveAt = Date.now(); return true; }
  holdRequest(signature) { const job = this.jobs.get(signature); if (!job) return () => {}; job.requests += 1; job.lastActiveAt = Date.now(); let released = false; return () => { if (!released) { released = true; job.requests = Math.max(0, job.requests - 1); job.lastActiveAt = Date.now(); } }; }
  reap(now = Date.now()) { const removed = []; for (const [signature, job] of this.jobs) if (!job.subscribers.size && !job.requests && now - job.lastActiveAt >= this.idleMs) { terminate(job.child); this.jobs.delete(signature); removed.push(job.id); } return removed; }
  activeWeight() { return [...this.jobs.values()].filter((job) => job.subscribers.size || job.requests).reduce((sum, job) => sum + job.weight, 0); }
  list() { return [...this.jobs.values()].map(snapshot); }
  closeAll() { for (const job of this.jobs.values()) terminate(job.child); this.jobs.clear(); }
  get(signature) { const job = this.jobs.get(signature); return job ? snapshot(job) : null; }
  privateJob(signature) { return this.jobs.get(signature) ?? null; }
  // Cache eviction can remove completed output while its in-memory job survives.
  // Reuse the job and subscribers, but regenerate only a known completed job.
  restartCompleted(signature, executionPlan) {
    const job = this.jobs.get(signature);
    if (!job || job.state !== "completed") return false;
    if (!job.subscribers.size && !job.requests && this.activeWeight() + job.weight > this.maximumWeight) throw new TranscodeAdmissionError();
    job.executionPlan = executionPlan; job.exitCode = null; job.diagnostics = []; job.lastActiveAt = Date.now();
    this.start(job); return true;
  }
  protectsCache(signature) {
    const job = this.jobs.get(signature);
    return Boolean(job && (job.subscribers.size || job.requests || ["planned", "starting", "running"].includes(job.state)));
  }
  start(job) {
    if (!this.spawnProcess) return;
    try {
      job.state = "starting"; const child = this.spawnProcess(job.executionPlan); job.child = child;
      child.stderr?.on("data", (chunk) => { job.diagnostics.push(String(chunk)); if (job.diagnostics.length > 20) job.diagnostics.shift(); });
      child.once("spawn", () => { job.state = "running"; job.lastActiveAt = Date.now(); });
      child.once("error", (error) => { job.state = "failed"; job.diagnostics.push(error.message); job.lastActiveAt = Date.now(); });
      child.once("close", (code) => { job.exitCode = code; job.child = null; job.state = code === 0 ? "completed" : "failed"; job.lastActiveAt = Date.now(); });
    } catch (error) { job.state = "failed"; job.diagnostics.push(error instanceof Error ? error.message : "Transcode process failed to start."); }
  }
}
export class TranscodeAdmissionError extends Error { constructor() { super("Transcode capacity is currently full."); this.code = "transcode_capacity_full"; } }
function snapshot(job) { return { id: job.id, signature: job.signature, state: job.state, weight: job.weight, subscribers: job.subscribers.size, requests: job.requests, exitCode: job.exitCode, diagnostic: job.diagnostics.join("").slice(-2_000) || null, lastActiveAt: new Date(job.lastActiveAt).toISOString() }; }
function terminate(child) { if (!child || child.killed) return; try { child.kill("SIGTERM"); } catch { /* Process may already have exited. */ } }
