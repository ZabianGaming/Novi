import { getSubtitleConfiguration } from "./config";
import type { ModuleManifest } from "../types";

export const subtitleManifest: ModuleManifest = {
  moduleId: "subtitles", name: "English subtitles", version: "0.2.0", description: "English sidecar, SubDL, and OpenSubtitles discovery with cached WebVTT delivery.", dependencies: ["core", "acquisition-torbox"],
  featureFlags: ["subtitles.english", "subtitles.torbox-sidecar", "subtitles.subdl", "subtitles.opensubtitles", "subtitles.cache", "subtitles.webvtt"], apiNamespaces: ["/api/v1/subtitles"], permissions: ["network:subdl", "network:opensubtitles", "provider:torbox-read", "storage:subtitle-cache"], commands: ["ResolveEnglishSubtitle"], events: { publishes: ["SubtitleReady.v1"], consumes: ["PlaybackStarted.v1", "ArtifactReady.v1"] },
  state: getSubtitleConfiguration().configured ? "enabled" : "degraded",
  health: () => ({ healthy: getSubtitleConfiguration().configured, ...(!getSubtitleConfiguration().configured ? { reason: "OpenSubtitles is not configured; only embedded and TorBox sidecar subtitles are available." } : {}) }),
};
