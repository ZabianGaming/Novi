import { randomUUID } from "node:crypto";

export class TranscodeManager {
  constructor({ maximumWeight = 4, idleMs = 30_000 } = {}) { this.maximumWeight = maximumWeight; this.idleMs = idleMs; this.jobs = new Map(); }
  subscribe(signature, sessionId, executionPlan, weight = 1) {
    if (!/^[a-f0-9]{32,128}$/i.test(signature) || !sessionId) throw new TypeError("Invalid transcode subscription.");
    let job = this.jobs.get(signature);
    if (!job) { if (this.activeWeight() + weight > this.maximumWeight) throw new TranscodeAdmissionError(); job = { id: `transcode_${randomUUID().replaceAll("-", "")}`, signature, executionPlan, weight, state: "planned", subscribers: new Set(), requests: 0, lastActiveAt: Date.now(), diagnostics: [] }; this.jobs.set(signature, job); }
    job.subscribers.add(sessionId); job.lastActiveAt = Date.now(); return snapshot(job);
  }
  release(signature, sessionId) { const job = this.jobs.get(signature); if (!job) return false; job.subscribers.delete(sessionId); job.lastActiveAt = Date.now(); return true; }
  holdRequest(signature) { const job = this.jobs.get(signature); if (!job) return () => {}; job.requests += 1; job.lastActiveAt = Date.now(); let released = false; return () => { if (!released) { released = true; job.requests = Math.max(0, job.requests - 1); job.lastActiveAt = Date.now(); } }; }
  reap(now = Date.now()) { const removed = []; for (const [signature, job] of this.jobs) if (!job.subscribers.size && !job.requests && now - job.lastActiveAt >= this.idleMs) { this.jobs.delete(signature); removed.push(job.id); } return removed; }
  activeWeight() { return [...this.jobs.values()].filter((job) => job.subscribers.size || job.requests).reduce((sum, job) => sum + job.weight, 0); }
  list() { return [...this.jobs.values()].map(snapshot); }
  closeAll() { this.jobs.clear(); }
}
export class TranscodeAdmissionError extends Error { constructor() { super("Transcode capacity is currently full."); this.code = "transcode_capacity_full"; } }
function snapshot(job) { return { id: job.id, signature: job.signature, state: job.state, weight: job.weight, subscribers: job.subscribers.size, requests: job.requests, lastActiveAt: new Date(job.lastActiveAt).toISOString() }; }
