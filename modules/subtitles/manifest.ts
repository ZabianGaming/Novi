import { getSubtitleConfiguration } from "./config";
import type { ModuleManifest } from "../types";

export const subtitleManifest: ModuleManifest = {
  moduleId: "subtitles", name: "English subtitles", version: "0.1.0", description: "English sidecar and OpenSubtitles discovery with browser-ready WebVTT delivery.", dependencies: ["core", "acquisition-torbox"],
  featureFlags: ["subtitles.english", "subtitles.torbox-sidecar", "subtitles.opensubtitles", "subtitles.webvtt"], apiNamespaces: ["/api/v1/subtitles"], permissions: ["network:opensubtitles", "provider:torbox-read"], commands: ["ResolveEnglishSubtitle"], events: { publishes: ["SubtitleReady.v1"], consumes: ["PlaybackStarted.v1", "ArtifactReady.v1"] },
  state: getSubtitleConfiguration().configured ? "enabled" : "degraded",
  health: () => ({ healthy: getSubtitleConfiguration().configured, ...(!getSubtitleConfiguration().configured ? { reason: "OpenSubtitles is not configured; only embedded and TorBox sidecar subtitles are available." } : {}) }),
};
