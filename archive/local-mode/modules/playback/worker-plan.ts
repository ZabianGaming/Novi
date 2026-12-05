import type { PlaybackPlan } from "./plan-types.ts";

export function playbackWorkerPlan(plan: PlaybackPlan, durationSeconds: number | null) {
  if (plan.video.action === "provider" || plan.audio.action === "provider") throw new Error("Provider-managed streams cannot be executed by the local media worker.");
  return { method: plan.method, videoStream: plan.selectedVideoStream ?? 0, audioStream: plan.selectedAudioStream ?? 1,
    videoCodec: plan.video.action === "transcode" ? "libx264" : "copy", sourceVideoCodec: plan.video.codec,
    audioCodec: plan.audio.action === "transcode" ? "aac" : "copy",
    videoBitRate: Math.max(250_000, Math.floor(plan.maxBitRate * .9)), audioBitRate: 192_000, audioChannels: 2,
    subtitleAction: plan.subtitle.action, format: "hls", segmentSeconds: 6, preset: "veryfast", renditions: plan.renditions,
    durationSeconds };
}
