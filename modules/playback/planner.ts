import type { DeviceProfile } from "../devices/types.ts";
import type { MediaSource, MediaStream } from "../media-sources/types.ts";
import type { PlaybackPlan, PlaybackReason, PlaybackReasonCode } from "./plan-types.ts";
import { selectAudioStream, selectSubtitleStream } from "./stream-selection.ts";
import { effectivePlaybackPolicy, type PlaybackPolicy } from "./policy.ts";
import { playbackRenditions } from "./renditions.ts";

export interface PlaybackRequest { audioStreamIndex?: number | null; subtitleStreamIndex?: number | null | "off"; quality?: "auto" | "original" | number; allowDirectPlay?: boolean; allowRemux?: boolean; allowTranscoding?: boolean }

export async function planPlayback(source: MediaSource, profile: DeviceProfile, request: PlaybackRequest = {}, policyInput: Partial<PlaybackPolicy> = {}): Promise<PlaybackPlan> {
  const policy = effectivePlaybackPolicy({ ...policyInput, allowDirectPlay: policyInput.allowDirectPlay !== false && request.allowDirectPlay !== false, allowRemux: policyInput.allowRemux !== false && request.allowRemux !== false, allowTranscoding: policyInput.allowTranscoding !== false && request.allowTranscoding !== false });
  const video = source.streams.find((stream) => stream.type === "video") ?? null;
  const audio = selectAudioStream(source.streams, request.audioStreamIndex, policy);
  const subtitle = selectSubtitleStream(source.streams, request.subtitleStreamIndex, audio?.language ?? null, policy);
  const direct = profile.directPlayProfiles.find((candidate) => candidate.container.includes(normalize(source.container)) && (!video || candidate.videoCodecs.includes(normalize(video.codec))) && (!audio || candidate.audioCodecs.includes(normalize(audio.codec))));
  const reasons: PlaybackReason[] = [];
  if (source.requiresOpening) reasons.push(reason("source-requires-opening"));
  if (!source.seekable) reasons.push(reason("source-not-seekable"));
  if (source.overallBitRate && source.overallBitRate > Math.min(policy.maxBitRate, profile.maxStreamingBitRate)) reasons.push(reason("network-bitrate-limit"));
  if (!direct) reasons.push(reason("container-profile-failed"));
  if (video?.bitDepth && video.bitDepth > 8 && !profile.supportsHdr10) reasons.push(reason("video-bit-depth-unsupported"));
  if (audio?.sampleRate && audio.sampleRate > 192_000) reasons.push(reason("audio-sample-rate-unsupported"));
  const subtitleProfile = subtitle ? profile.subtitleProfiles.find((candidate) => candidate.format === normalize(subtitle.codec)) : null;
  if (subtitle && (!subtitleProfile || ["convert", "burn-in"].includes(subtitleProfile.method))) reasons.push(reason("selected-subtitle-requires-conversion"));

  const needsVideo = reasons.some((entry) => ["video-bit-depth-unsupported", "network-bitrate-limit"].includes(entry.code)) || subtitleProfile?.method === "burn-in";
  const needsAudio = Boolean(audio && !direct?.audioCodecs.includes(normalize(audio.codec)));
  const needsContainer = !direct;
  let method: PlaybackPlan["method"] = needsVideo ? "video-transcode" : needsAudio ? "audio-transcode" : needsContainer ? "remux" : "direct-play";
  if (method === "direct-play" && !policy.allowDirectPlay) { reasons.push(reason("direct-play-disabled-by-user-policy")); method = policy.allowRemux ? "remux" : "video-transcode"; }
  if (method === "remux" && !policy.allowRemux) { reasons.push(reason("remux-disabled-by-user-policy")); method = "video-transcode"; }
  if ((method === "audio-transcode" || method === "video-transcode") && !policy.allowTranscoding) { reasons.push(reason("transcoding-disabled-by-user-policy")); throw new PlaybackPlanningError("No allowed playback method can satisfy this device.", reasons); }
  const output = method === "direct-play" ? normalize(source.container) || "mp4" : "mp4";
  const signatureInput = { fingerprint: source.fingerprint, profile: profile.profileVersion, method, video: video?.index ?? null, audio: audio?.index ?? null, subtitle: subtitle?.index ?? null, output, maxBitRate: Math.min(policy.maxBitRate, profile.maxStreamingBitRate), hardwarePreference: policy.hardwarePreference, quality: request.quality ?? "auto", compatibility: 1 };
  const signature = await digest(JSON.stringify(signatureInput));
  const subtitleAction = !subtitle ? "none" : subtitleProfile?.method === "embed" ? "external" : subtitleProfile?.method ?? "burn-in";
  const maxBitRate = Math.min(policy.maxBitRate, profile.maxStreamingBitRate); const requestedHeight = typeof request.quality === "number" ? request.quality : video?.height ?? 1080;
  const renditions = method === "video-transcode" ? playbackRenditions(video ? { width: video.width, height: video.height, bitRate: video.bitRate } : null, requestedHeight, maxBitRate, request.quality === "auto" || request.quality === undefined) : [];
  return { id: `plan_${signature.slice(0, 24)}`, method, sourceId: source.id, deviceProfileId: profile.id, selectedVideoStream: video?.index ?? null, selectedAudioStream: audio?.index ?? null, selectedSubtitleStream: subtitle?.index ?? null, outputContainer: output, protocol: method === "direct-play" ? "file" : "hls-fmp4", video: streamPlan(video, method === "video-transcode"), audio: streamPlan(audio, method === "audio-transcode" || method === "video-transcode" && needsAudio), subtitle: { action: subtitleAction, codec: subtitle?.codec ?? null }, maxBitRate, reasons, hardwarePreference: policy.hardwarePreference, renditions, signature };
}

export class PlaybackPlanningError extends Error { readonly reasons: PlaybackReason[]; constructor(message: string, reasons: PlaybackReason[]) { super(message); this.name = "PlaybackPlanningError"; this.reasons = reasons; } }
function reason(code: PlaybackReasonCode): PlaybackReason { return { code }; }
function normalize(value: string | null) { const lower = (value ?? "").toLowerCase(); return lower === "matroska" ? "mkv" : lower === "avc1" ? "h264" : lower === "subrip" ? "srt" : lower; }
function streamPlan(stream: MediaStream | null, transcode: boolean) { return { action: !stream ? "drop" as const : transcode ? "transcode" as const : "copy" as const, codec: stream ? transcode ? stream.type === "audio" ? "aac" : "h264" : stream.codec : null } }
async function digest(value: string) { const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
