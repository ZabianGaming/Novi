import type { ModuleManifest } from "../types";

export const playbackManifest: ModuleManifest = {
  moduleId: "playback", name: "Playback and progress", version: "0.1.0",
  description: "Account-scoped cross-device resume state and the delivery contract for local and provider media.", dependencies: ["core", "accounts"],
  featureFlags: ["playback.progress.sync", "playback.progress.local-fallback", "playback.range-delivery", "playback.hls-fallback", "playback.shared-transcode"], apiNamespaces: ["/api/v1/playback"],
  permissions: ["playback:start", "playback:progress-own"], commands: ["RecordPlaybackProgress", "CompletePlayback"],
  events: { publishes: ["PlaybackProgressed.v1", "PlaybackCompleted.v1"], consumes: ["MediaPromoted.v1"] }, state: "enabled",
  health: () => ({ healthy: true }),
};
