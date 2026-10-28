import { checkResumeCompatibility, resumeNeedsAppleRemux } from "../playback/resume-compatibility.ts";
import type { MediaSource, MediaStreamType } from "../media-sources/types.ts";
import { dynamicRangeFromProbe, dynamicRangeFileHint, acceptsHdrProbe, type DynamicRange } from "../profiles/dynamic-range.ts";
import { LocalLibraryClient, LocalLibraryError } from "../library/client.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { D1ActivityRepository } from "../observability/activity-repository.ts";
import type { AcquisitionInput, WatchState } from "./service";

type SourceProbe = Awaited<ReturnType<LocalLibraryClient["probeSource"]>>;
interface VerifiedProbe { sourceProbe?: SourceProbe; format: DynamicRange; video?: { codecName: string; width: number | null; height: number | null }; bitRate?: number | null }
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
    const result: VerifiedProbe = { sourceProbe: probe, format: resolved, video: probe.streams.find(stream => stream.codecType === "video"), bitRate: probe.bitRate };
    verified.set(key, { probe: result, expires: Date.now() + 5 * 60_000 });
    return result;
  } catch { throw new LocalLibraryError("Novi could not verify the selected file's video format. Try again shortly.", 503, "dynamic_range_probe_failed"); }
  finally { await worker.releaseSource(handle.handleId, sessionId).catch(() => undefined); }
}

export async function verifyWatchDynamicRange(state: WatchState, input: AcquisitionInput, probeRange = probeWatchRange): Promise<WatchState> {
  if (input.directOnly && state.state === "ready" && !/^\/watch\/\d+\/\d+(?:[?]|$)/.test(state.streamHref ?? "")) return { state: "incompatible", rejectedSource: state.streamHref?.split("?")[0], detail: "Direct playback requires a compatible TorBox copy." };
  if (state.state !== "ready" || !state.streamHref || !input.deviceId) return state;
  const remote = /^\/watch\/(\d+)\/(\d+)/.exec(state.streamHref);
  const local = /^\/watch\/local\/([a-zA-Z0-9_-]+)/.exec(state.streamHref);
  if (!remote && !local) return state;
  // Direct TorBox delivery is verified by the browser, never the local worker.
  if (remote && input.directOnly) return state;
  const probe = await probeRange(remote ? "torbox" : "local", remote ? `${remote[1]}:${remote[2]}` : local![1]);
  const compatibility = input.directOnly ? await inspectDirectCompatibility(probe, input) : {direct:true,reasons:[]};
  const direct = compatibility.direct;
  if (direct && acceptsHdrProbe(probe, input.streamingProfile?.hdrPreference, input.hdrCapabilities)) return state;
  const detail = !direct ? "This copy cannot play directly on this device. Looking for a compatible TorBox release." : "This file's HDR format, resolution or bitrate does not match this device or preference. Looking for a compatible release.";
  const database = getRuntimeBindings().DB;
  try {
    await new D1ActivityRepository(database).append({ id: crypto.randomUUID(), severity: "warning", category: "playback-selection", eventType: "playback.source.incompatible",
      userId: input.userId ?? null, deviceId: input.deviceId, itemId: null, sessionId: null, taskRunId: null,
      message: detail, detail: { title: input.title, jobId: state.jobId ?? null, source:state.streamHref.split("?")[0], container:probe.sourceProbe?.format ?? null, audio:probe.sourceProbe?.streams.filter(stream=>stream.codecType === "audio").map(stream=>({codec:stream.codecName,channels:stream.channels,language:stream.language,default:stream.default})) ?? [], reasons:compatibility.reasons, format: probe.format, video: probe.video ?? null, bitRate: probe.bitRate ?? null, capabilities: input.hdrCapabilities ?? {}, preference: input.streamingProfile?.hdrPreference ?? "auto" }, createdAt: new Date().toISOString() });
  } catch { /* A diagnostic failure must not prevent trying another release. */ }
  return { state: "incompatible", jobId: state.jobId, rejectedSource: state.streamHref.split("?")[0], detail };
}

/** Reuse the range probe so direct selection checks audio and packaging too. */
export async function isDirectCompatible(probe: VerifiedProbe, input: AcquisitionInput): Promise<boolean> {
  return (await inspectDirectCompatibility(probe,input)).direct;
}

async function inspectDirectCompatibility(probe: VerifiedProbe, input: AcquisitionInput): Promise<{direct:boolean;reasons:string[]}> {
  if (!input.deviceProfile || !probe.sourceProbe) return {direct:false,reasons:["media-probe-incomplete"]};
  const facts = probe.sourceProbe;
  const formats = facts.format?.toLowerCase().split(",") ?? [];
  const container = formats.includes("mp4") ? "mp4" : formats.includes("webm") ? "webm" : formats[0] === "matroska" ? "mkv" : formats[0] ?? null;
  const id = "source_direct_probe" as MediaSource["id"];
  const source: MediaSource = {
    id, itemId: "item_direct_probe" as MediaSource["itemId"], provider: "torbox", protocol: "https", displayName: "Selected media",
    container, size: facts.size ?? null, durationSeconds: facts.duration, overallBitRate: facts.bitRate ?? null,
    seekable: true, requiresOpening: true, supportsRange: true, available: true, fingerprint: "direct-probe", probeVersion: 2,
    streams: facts.streams.filter(stream => ["video", "audio", "subtitle", "attachment", "data"].includes(stream.codecType)).map(stream => ({
      id: `${id}:${stream.index}`, sourceId: id, index: stream.index, type: stream.codecType as MediaStreamType,
      codec: stream.codecName, profile: stream.profile, level: stream.level ?? null, bitRate: stream.bitRate ?? null,
      bitDepth: stream.bitDepth ?? null, width: stream.width, height: stream.height, frameRate: stream.frameRate ?? null,
      channels: stream.channels, sampleRate: stream.sampleRate ?? null, language: stream.language ?? null, title: stream.title ?? null,
      isDefault: stream.default === true, isForced: stream.forced === true, isHearingImpaired: stream.hearingImpaired === true, isAttachment: stream.codecType === "attachment",
    })),
  };
  try {
    const applePackaging = resumeNeedsAppleRemux(input.devicePlatform ?? null, facts.streams);
    const result = await checkResumeCompatibility(source, input.deviceProfile, {}, input.hdrCapabilities?.maxBitRate ?? input.deviceProfile.maxStreamingBitRate, applePackaging);
    return {direct:result.direct,reasons:[...result.reasons.map(reason=>reason.code),...(applePackaging ? ["apple-hevc-packaging"] : [])]};
  } catch { return {direct:false,reasons:["compatibility-check-failed"]}; }
}
