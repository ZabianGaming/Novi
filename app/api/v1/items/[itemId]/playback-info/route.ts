import { directLinkRefreshSeconds } from "@/modules/torbox/link-lifetime";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { serverStoreConfigured } from "@/modules/deployment/server-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { itemId } from "@/modules/domain/ids";
import { getDevice } from "@/modules/devices/registration";
import { directFormatAllowed, videoCodecHint } from "@/modules/acquisition/direct-format";
import { mayStartInAnotherLanguage } from "@/modules/acquisition/release-language";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { playbackDeviceKey } from "@/modules/acquisition/version-success";
import { versionAccountScope } from "@/modules/acquisition/version-store";
import { SupabaseLibraryItemRepository } from "@/modules/media-items/repository";
import { createDefaultMediaSourceManager } from "@/modules/media-sources/default-manager";
import { SupabasePlaybackSessionRepository } from "@/modules/playback/session-repository";
import { sourceResolution } from "@/modules/library/quality";
import { TorBoxClient, TorBoxClientError, assertBrowserSafeTorBoxUrl } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import type { PlaybackPlan } from "@/modules/playback/plan-types";
import { sourceRecord, SourceStorageError } from "@/modules/media-sources/cloud-store";
import { dynamicRangeHint } from "@/modules/profiles/dynamic-range";
import { reviewedIntro } from "@/modules/playback/intro-markers";
import { reviewedCredits } from "@/modules/playback/credits-markers";
import { problemFor, readJson } from "@/modules/http/problem";
import { parseTorBoxSourceKey } from "@/modules/torbox/source-key";
import { savedManualSourceAllowed } from "@/modules/playback/manual-source";
import { isFirefoxBrowser, isMp4Name, probeMp4Layout } from "@/modules/playback/mp4-layout";
const routeProblem = problemFor("Playback error");
const problem = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) => routeProblem(status, code, detail, { extra, headers: typeof extra.retryAfterSeconds === "number" ? { "retry-after": String(extra.retryAfterSeconds) } : {} });

interface RequestBody { manualPlayback?: boolean; providerStreaming?: boolean; resumeSource?:boolean; delivery?: "torbox-direct" | "novi"; deviceId?: string; startPositionSeconds?: number; sourceId?: string | null; audioStreamIndex?: number | null; subtitleStreamIndex?: number | null | "off"; quality?: "auto" | "original" | number; allowVideoStreamCopy?: boolean; allowDirectPlay?: boolean; allowRemux?: boolean; allowTranscoding?: boolean }

export async function POST(request: Request, context: { params: Promise<{ itemId: string }> }) {
  const correlationId=request.headers.get("x-novi-request-id")||`playback_${crypto.randomUUID().replaceAll("-","")}`;
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to start playback.");
  if (!serverStoreConfigured()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  let canonicalId: string; try { canonicalId = itemId((await context.params).itemId); } catch { return problem(400, "invalid_item_id", "A valid item ID is required."); }
  const input = await readJson<RequestBody>(request, () => problem(400, "invalid_playback_request", "A JSON playback request is required.")); if (input instanceof Response) return input;
  if (input.manualPlayback !== undefined && typeof input.manualPlayback !== "boolean") return problem(400, "invalid_manual_playback", "The manual playback request is invalid.");
  const manualRequested = input.manualPlayback === true;
  if (manualRequested && !input.sourceId) return problem(400, "manual_source_required", "Manual playback must identify the exact source.");
  if (input.providerStreaming !== undefined && typeof input.providerStreaming !== "boolean") return problem(400, "invalid_provider_streaming", "The provider streaming request is invalid.");
  if (input.resumeSource !== undefined && typeof input.resumeSource !== "boolean") return problem(400, "invalid_resume_source", "The resume-source check is invalid.");
  if (input.resumeSource && !input.sourceId) return problem(400, "resume_source_required", "Resume must identify the previously watched source.");
  if (input.delivery !== undefined && input.delivery !== "torbox-direct" && input.delivery !== "novi") return problem(400, "invalid_delivery", "Choose direct TorBox delivery.");
  if (!input.deviceId) return problem(400, "device_required", "Register a playback device first.");
  const resolved = await Promise.all([new SupabaseLibraryItemRepository().get(itemId(canonicalId)), getDevice(user.id, input.deviceId), createDefaultMediaSourceManager().resolve({ itemId: itemId(canonicalId), ...(input.sourceId ? { sourceId: input.sourceId } : {}) }, { userId: user.id, signal: request.signal })]).catch((error: unknown) => {
    if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly.");
    if (error && typeof error === "object" && "code" in error && error.code === "catalog_storage_unavailable") return problem(503, "catalog_storage_unavailable", "The catalog is temporarily unavailable. Try again shortly.");
    throw error;
  });
  if (resolved instanceof Response) return resolved;
  const [item, device, sources] = resolved;
  if (!item) return problem(404, "item_not_found", "That library item is unavailable.");
  if (!device) return problem(403, "device_not_registered", "Register this playback device first.");
  const source = input.sourceId ? sources.find((candidate) => candidate.id === input.sourceId) : sources[0];
  if (!source) return problem(409, "source_unavailable", "No available source can play this item.");
  // Playback streams straight from TorBox to the browser; Novi does not relay or convert media.
  if (source.provider !== "torbox" || input.delivery === "novi") return unsupportedCloudResponse();
  const playSessionId = `session_${crypto.randomUUID().replaceAll("-", "")}`;
  const planningSource = source;
  const introConfig = item.kind === "episode" ? process.env.NOVI_EPISODE_INTROS : undefined;
  const creditsConfig = item.kind === "episode" ? process.env.NOVI_EPISODE_CREDITS : undefined;
  const intro = reviewedIntro(introConfig, canonicalId, source.id);
  const credits = reviewedCredits(creditsConfig, canonicalId, source.id, "original");
  try {
    const row = await sourceOwnership(source.id);
    const identity = parseTorBoxSourceKey(row.providerKey);
    if (!identity) throw new Error("TorBox source identity is invalid.");
    // The client's word alone never relaxes the guards: the file must be a saved version of this title.
    let manualPlayback = false;
    if (manualRequested) {
      try { manualPlayback = await savedManualSourceAllowed(canonicalId, identity); }
      catch { return problem(503, "saved_version_unavailable", "Saved version preferences could not be checked. Try again shortly."); }
    }
    let direct = await getGuardedTorBoxSource(identity.id, identity.fileId, { consumer: playSessionId, kind: identity.kind });
    if (!manualPlayback && input.providerStreaming && !["sdr", "unknown"].includes(dynamicRangeHint(`${direct.fileName ?? ""} ${direct.releaseName ?? ""}`))) return problem(409, "direct_source_incompatible", "HDR conversion is not verified for this provider route.");
    const originalAllowed = directFormatAllowed(direct.fileName ?? source.displayName, { directOnly: true, deviceProfile: device.profile }, direct.releaseName ?? source.displayName);
    // Manual choice may attempt the original even when filename hints reject it.
    // Prefer the provider's browser stream for those formats when available.
    const manualProviderAvailable = manualPlayback && !originalAllowed && await new TorBoxClient().supportsWebStreaming().catch(() => false);
    // Firefox reads an MP4 whose index follows its media data from the start, so a
    // large file takes minutes to begin. Only Firefox sessions pay for this check:
    // one 64 KB request, remembered per file. TorBox's converted stream of the same
    // file starts promptly; without it, the original still plays, slowly.
    const firefoxSlowStart = !manualPlayback && input.providerStreaming !== true && originalAllowed
      && isFirefoxBrowser(request.headers.get("user-agent"), device.profile.name)
      && isMp4Name(direct.fileName ?? source.displayName)
      && await probeMp4Layout(`${identity.kind ?? "torrent"}:${identity.id}:${identity.fileId}`, direct.url, { signal: request.signal }) === "index-last";
    const firefoxConversion = firefoxSlowStart && ["sdr", "unknown"].includes(dynamicRangeHint(`${direct.fileName ?? ""} ${direct.releaseName ?? ""}`))
      && directFormatAllowed(direct.fileName ?? source.displayName, { directOnly: true, providerStreaming: true, deviceProfile: device.profile }, direct.releaseName ?? source.displayName)
      && await new TorBoxClient().supportsWebStreaming().catch(() => false);
    // Personal videos keep their own audio; only catalog titles follow the language preference.
    const wantsEnglish = /_tvdb_/.test(canonicalId) && (await readAccountStreamingProfile(user.id).catch(() => null))?.releaseLanguage === "english";
    const catalogTitle = item.preferredTitle.replace(/\s+S\d+E\d+$/i, "");
    const mixedLanguages = wantsEnglish && [direct.releaseName, direct.fileName].some(name => name && mayStartInAnotherLanguage(name, [catalogTitle]));
    // A browser or TV plays an original file's default track. Only TorBox's stream can start a mixed-language copy in English.
    const languageConversion = mixedLanguages && originalAllowed && !manualPlayback && input.providerStreaming !== true
      && ["sdr", "unknown"].includes(dynamicRangeHint(`${direct.fileName ?? ""} ${direct.releaseName ?? ""}`))
      && directFormatAllowed(direct.fileName ?? source.displayName, { directOnly: true, providerStreaming: true, deviceProfile: device.profile }, direct.releaseName ?? source.displayName)
      && await new TorBoxClient().supportsWebStreaming().catch(() => false);
    const optionalConversion = firefoxConversion || languageConversion;
    let providerStreaming = input.providerStreaming === true || optionalConversion || !originalAllowed && (!manualPlayback || manualProviderAvailable);
    const sourceCodec = videoCodecHint(direct.fileName ?? "") ?? videoCodecHint(direct.releaseName ?? "");
    const verifyProviderOutput = !manualPlayback && (input.providerStreaming === true || Boolean(sourceCodec && !device.profile.directPlayProfiles.some(profile => profile.videoCodecs.includes(sourceCodec))));
    if (verifyProviderOutput && !device.profile.directPlayProfiles.some(profile => profile.videoCodecs.includes("h264") && profile.audioCodecs?.includes("aac"))) return problem(409, "direct_source_incompatible", "This device does not advertise the verified H.264/AAC output profile.");
    if (providerStreaming) try {
      if ((!manualPlayback && !directFormatAllowed(direct.fileName ?? source.displayName, { directOnly: true, providerStreaming: true, deviceProfile: device.profile }, direct.releaseName ?? source.displayName)) || !await new TorBoxClient().supportsWebStreaming()) return problem(409, "direct_source_incompatible", "This version needs TorBox Pro compatible streaming or a different browser-compatible copy.");
      direct = await getGuardedTorBoxSource(identity.id, identity.fileId, { consumer: playSessionId, providerStreaming: true, verifyProviderOutput, kind: identity.kind, ...(wantsEnglish ? { audio: "english" as const } : {}) });
      // Only a copy labelled as mixed-language is skipped: a Korean show's ordinary copy has no English audio either.
      if (direct.englishAudioMissing && mixedLanguages && !manualPlayback) return problem(409, "direct_source_incompatible", "This copy has no English audio. Try a new version.");
      if (verifyProviderOutput && !direct.providerOutput) return problem(503, "torbox_output_unavailable", "TorBox output verification is temporarily unavailable.");
      if (direct.providerOutput && (direct.providerOutput.width > device.profile.maxWidth || direct.providerOutput.height > device.profile.maxHeight)) return problem(409, "direct_source_incompatible", "The provider stream exceeds this device's verified resolution limit.");
    } catch (error) {
      // The conversion was only a faster start or a better track for a playable original: fall back to it.
      if (!optionalConversion || input.providerStreaming === true) throw error;
      providerStreaming = false;
    }
    const slowStart = firefoxSlowStart && !providerStreaming;
    assertBrowserSafeTorBoxUrl(direct.url);
    // Provider conversion is inspected with a bounded stream prefix; raw direct
    // delivery still relies on the browser for actual decoding acceptance.
    const video = planningSource.streams.find((stream) => stream.type === "video");
    const audio = planningSource.streams.find((stream) => stream.type === "audio" && stream.isDefault) ?? planningSource.streams.find((stream) => stream.type === "audio");
    const plan: PlaybackPlan = {
      ...(direct.providerOutput ? { providerOutputVerified: true } : {}),
      ...(providerStreaming && direct.audioIndex !== undefined ? { providerAudioIndex: direct.audioIndex } : {}),
      sourcePreparation: await versionAccountScope().then(async accountScope => accountScope ? { accountScope, deviceKey: await playbackDeviceKey(device.id, device.profile) } : undefined),
      id: `plan_${playSessionId}`, signature: `torbox-direct:${playSessionId}`,
      method: direct.providerOutput?.inputVideoCodec === "hevc" ? "video-transcode" : providerStreaming ? "remux" : "direct-play", sourceId: source.id, deviceProfileId: device.profile.id,
      selectedVideoStream: video?.index ?? null, selectedAudioStream: audio?.index ?? null, selectedSubtitleStream: null,
      outputContainer: providerStreaming ? "mpegts" : source.container ?? "unknown", protocol: providerStreaming ? "hls-ts" : "file",
      video: { action: direct.providerOutput?.inputVideoCodec === "hevc" ? "transcode" : providerStreaming ? "provider" : "copy", codec: direct.providerOutput?.videoCodec ?? video?.codec ?? null }, audio: { action: providerStreaming ? "provider" : "copy", codec: direct.providerOutput?.audioCodec ?? audio?.codec ?? null },
      subtitle: { action: "none", codec: null }, maxBitRate: 0, reasons: firefoxSlowStart ? [{ code: "mp4-index-at-end", detail: providerStreaming ? "provider-conversion" : "direct-slow-start" }] : [], hardwarePreference: "auto", renditions: [],
    };
    const sessions = new SupabasePlaybackSessionRepository();
    const session = await sessions.create({ id: playSessionId, userId: user.id, deviceId: device.id, itemId: canonicalId, sourceId: source.id, plan, positionSeconds: input.startPositionSeconds ?? 0 });
    if (!session) throw new Error("Playback session could not be created.");
    await sessions.transition(playSessionId, user.id, "ready");
    const deliveryIntro = providerStreaming ? reviewedIntro(introConfig, canonicalId, source.id, "torbox-provider") : intro;
    const deliveryCredits = providerStreaming ? reviewedCredits(creditsConfig, canonicalId, source.id, "torbox-provider") : credits;
    return Response.json({
      durationSeconds: planningSource.durationSeconds, playSessionId, correlationId, state: "ready",
      ...(deliveryIntro || deliveryCredits ? { episodeMarkers: { intro: deliveryIntro, credits: deliveryCredits } } : {}),
      delivery: "torbox-direct", providerStreaming, ...(slowStart ? { slowStart: "firefox-index-last" } : {}), refreshAfterSeconds: directLinkRefreshSeconds(direct.expiresAt),
      selectedSourceId: source.id, videoCodecHint: providerStreaming ? null : videoCodecHint(direct.fileName ?? "") ?? videoCodecHint(direct.releaseName ?? source.displayName), method: plan.method, streamUrl: direct.url.toString(), masterPlaylistUrl: null,
      audioStreams: [], subtitleStreams: [], selectedAudioStreamIndex: audio?.index ?? null, selectedSubtitleStreamIndex: null,
      reasons: [], qualityOptions: ["auto", "original"],
      // TorBox metadata describes the input file; the guarded URL may be a lower-resolution conversion.
      sourceVideo: sourceResolution([video, direct.providerOutput], [direct.fileName, direct.releaseName, source.displayName]),
    }, { status: 201, headers: { "cache-control": "private, no-store", "x-novi-request-id": correlationId } });
  } catch (error) {
    if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly.");
    if (error instanceof TorBoxClientError || error instanceof TorBoxStreamGuardError) return problem(error.status, error.code, error.message, { ...(error.retryAfter ? { retryAfterSeconds:error.retryAfter } : {}) });
    return problem(500, "playback_session_failed", "Novi could not create the playback session.");
  }
}
async function sourceOwnership(id: string) { const row = await sourceRecord(id, true); if (!row) throw new Error("Playback source ownership is unavailable."); return { providerKey: row.provider_key }; }
