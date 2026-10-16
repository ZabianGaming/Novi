import { dynamicRangeFromProbe, dynamicRangeFileHint, acceptsHdrProbe, type DynamicRange } from "../profiles/dynamic-range.ts";
import { LocalLibraryClient, LocalLibraryError } from "../library/client.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { D1ActivityRepository } from "../observability/activity-repository.ts";
import type { AcquisitionInput, WatchState } from "./service";

interface VerifiedProbe { format: DynamicRange; video?: { codecName: string; width: number | null; height: number | null }; bitRate?: number | null }
const verified = new Map<string, { probe: VerifiedProbe; expires: number }>();

/** Check the selected file, not a release label. Handles are temporary and always released. */
export async function probeWatchRange(provider: "local" | "torbox", providerKey: string, worker = new LocalLibraryClient(), torbox = new TorBoxClient()) {
  const remote = provider === "torbox" ? await torbox.getStreamSource(...providerKey.split(":").map(Number) as [number, number]) : null;
  const key = `${provider}:${providerKey}:${remote?.size ?? ""}:${remote?.fileName ?? ""}`;
  const cached = verified.get(key);
  if (cached && cached.expires > Date.now()) return cached.probe;
  const sessionId = `session_${crypto.randomUUID().replaceAll("-", "")}`;
  const sourceId = `source_${crypto.randomUUID().replaceAll("-", "")}`;
  const handle = await worker.openSource({ provider, providerKey, sourceId, sessionId, supportsRange: true, ...(remote ? { input: remote.url.toString() } : {}) });
  try {
    const probe = await worker.probeSource(handle.handleId);
    const format = dynamicRangeFromProbe(probe.streams);
    // An unlabelled transfer characteristic must not erase an explicit HDR label.
    const resolved = format === "unknown" && remote ? dynamicRangeFileHint(remote.releaseName ?? "", remote.fileName ?? "") : format;
    if (verified.size >= 200) verified.delete(verified.keys().next().value!);
    const result: VerifiedProbe = { format: resolved, video: probe.streams.find(stream => stream.codecType === "video"), bitRate: probe.bitRate };
    verified.set(key, { probe: result, expires: Date.now() + 5 * 60_000 });
    return result;
  } catch { throw new LocalLibraryError("Novi could not verify the selected file's video format. Try again shortly.", 503, "dynamic_range_probe_failed"); }
  finally { await worker.releaseSource(handle.handleId, sessionId).catch(() => undefined); }
}

export async function verifyWatchDynamicRange(state: WatchState, input: AcquisitionInput, probeRange = probeWatchRange): Promise<WatchState> {
  if (state.state !== "ready" || !state.streamHref || !input.deviceId) return state;
  const remote = /^\/watch\/(\d+)\/(\d+)/.exec(state.streamHref);
  const local = /^\/watch\/local\/([a-zA-Z0-9_-]+)/.exec(state.streamHref);
  if (!remote && !local) return state;
  const probe = await probeRange(remote ? "torbox" : "local", remote ? `${remote[1]}:${remote[2]}` : local![1]);
  if (acceptsHdrProbe(probe, input.streamingProfile?.hdrPreference, input.hdrCapabilities)) return state;
  const detail = "This file's HDR format, resolution or bitrate does not match this device or preference. Looking for a compatible release.";
  const database = getRuntimeBindings().DB;
  if (database) {
    try {
      await new D1ActivityRepository(database).append({ id: crypto.randomUUID(), severity: "warning", category: "playback-selection", eventType: "playback.source.incompatible",
        userId: input.userId ?? null, deviceId: input.deviceId, itemId: null, sessionId: null, taskRunId: null,
        message: detail, detail: { title: input.title, jobId: state.jobId ?? null, format: probe.format, video: probe.video ?? null, bitRate: probe.bitRate ?? null, capabilities: input.hdrCapabilities ?? {}, preference: input.streamingProfile?.hdrPreference ?? "auto" }, createdAt: new Date().toISOString() });
    } catch { /* A diagnostic failure must not prevent trying another release. */ }
  }
  return { state: "incompatible", jobId: state.jobId, rejectedSource: state.streamHref.split("?")[0], detail };
}
