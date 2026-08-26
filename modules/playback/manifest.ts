import type { ModuleManifest } from "../types";

export const playbackManifest: ModuleManifest = {
  moduleId: "playback", name: "Playback and progress", version: "0.2.0",
  description: "Device-aware deterministic planning, scoped viewer sessions, delivery, transcoding, and account-scoped progress.", dependencies: ["core", "accounts"],
  featureFlags: ["playback.device-profiles", "playback.deterministic-planning", "playback.scoped-tokens", "playback.sessions", "playback.direct-play", "playback.remux", "playback.audio-transcode", "playback.video-transcode", "playback.adaptive-hls", "playback.hardware-acceleration", "playback.progress.sync", "playback.progress.local-fallback", "playback.range-delivery", "playback.hls-fallback", "playback.shared-transcode"], apiNamespaces: ["/api/v1/devices", "/api/v1/items", "/api/v1/playback"],
  permissions: ["playback:start", "playback:progress-own"], commands: ["RegisterDevice", "RevokeDevice", "PlanPlayback", "StartPlaybackSession", "HeartbeatPlaybackSession", "StopPlaybackSession", "RecordPlaybackProgress", "CompletePlayback"],
  events: { publishes: ["PlaybackStarted.v1", "PlaybackPaused.v1", "PlaybackStopped.v1", "PlaybackProgressed.v1", "PlaybackCompleted.v1", "TranscodeStarted.v1", "TranscodeFailed.v1"], consumes: ["MediaPromoted.v1", "MediaSourceChanged.v1"] }, state: "enabled",
  health: () => ({ healthy: true }),
};
