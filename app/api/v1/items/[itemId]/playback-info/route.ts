import { directLinkRefreshSeconds } from "@/modules/torbox/link-lifetime";
import { deploymentMode } from "@/modules/deployment/profile";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { dynamicRangeFromProbe, dynamicRangeHint, acceptsDynamicRange, type DynamicRange } from "@/modules/profiles/dynamic-range";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { itemId } from "@/modules/domain/ids";
import { getDevice } from "@/modules/devices/registration";
import { directFormatAllowed, videoCodecHint } from "@/modules/acquisition/direct-format";
import { playbackDeviceKey } from "@/modules/acquisition/version-success";
import { versionAccountScope } from "@/modules/acquisition/version-store";
import { D1LibraryItemRepository } from "@/modules/media-items/repository";
import { createDefaultMediaSourceManager } from "@/modules/media-sources/default-manager";
import { resumeNeedsAppleRemux } from "@/modules/playback/resume-compatibility";
import { planPlayback, PlaybackPlanningError } from "@/modules/playback/planner";
import { playbackWorkerPlan } from "@/modules/playback/worker-plan";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { issuePlaybackToken } from "@/modules/playback/tokens";
import { D1TranscodeRepository } from "@/modules/playback/transcode-repository";
import { loadPlaybackSettings } from "@/modules/playback/settings";
import { loadTorBoxPlaybackSettings } from "@/modules/torbox/playback-settings";
import { getRuntimeBindings } from "@/modules/runtime";
import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { sourceResolution } from "@/modules/library/quality";
import { TorBoxClient, TorBoxClientError, assertBrowserSafeTorBoxUrl } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import { D1ActivityRepository } from "@/modules/observability/activity-repository";
import type { MediaSource, MediaStream, MediaStreamType } from "@/modules/media-sources/types";
import { cloudSourcesEnabled, sourceRecord, sourceStreamRecords, sourceIdentityStatements, updateSourceProbe, probeStreamRecords, SourceStorageError } from "@/modules/media-sources/cloud-store";
import { catalogIdentityStatements } from "@/modules/media-items/cloud-catalog";
import { problemFor, readJson } from "@/modules/http/problem";
import { parseTorBoxSourceKey } from "@/modules/torbox/source-key";
import { savedManualSourceAllowed } from "@/modules/playback/manual-source";
import { introFromChapters, reviewedIntro } from "@/modules/playback/intro-markers";
import { finalCreditsFromChapters, reviewedCredits } from "@/modules/playback/credits-markers";
const routeProblem = problemFor("Playback error");
const problem = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) => routeProblem(status, code, detail, { extra, headers: typeof extra.retryAfterSeconds === "number" ? { "retry-after": String(extra.retryAfterSeconds) } : {} });

interface RequestBody { manualPlayback?: boolean; providerStreaming?: boolean; resumeSource?:boolean; delivery?: "torbox-direct" | "novi"; deviceId?: string; startPositionSeconds?: number; sourceId?: string | null; audioStreamIndex?: number | null; subtitleStreamIndex?: number | null | "off"; quality?: "auto" | "original" | number; allowVideoStreamCopy?: boolean; allowDirectPlay?: boolean; allowRemux?: boolean; allowTranscoding?: boolean }

export async function POST(request: Request, context: { params: Promise<{ itemId: string }> }) {
  const correlationId=request.headers.get("x-novi-request-id")||`playback_${crypto.randomUUID().replaceAll("-","")}`;
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to start playback.");
  const database = getRuntimeBindings().DB; if (!database && !cloudPlaybackEnabled()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  let canonicalId: string; try { canonicalId = itemId((await context.params).itemId); } catch { return problem(400, "invalid_item_id", "A valid item ID is required."); }
  const input = await readJson<RequestBody>(request, () => problem(400, "invalid_playback_request", "A JSON playback request is required.")); if (input instanceof Response) return input;
  if (input.manualPlayback !== undefined && typeof input.manualPlayback !== "boolean") return problem(400, "invalid_manual_playback", "The manual playback request is invalid.");
  const manualRequested = input.manualPlayback === true;
  if (manualRequested && !input.sourceId) return problem(400, "manual_source_required", "Manual playback must identify the exact source.");
  if (input.providerStreaming !== undefined && typeof input.providerStreaming !== "boolean") return problem(400, "invalid_provider_streaming", "The provider streaming request is invalid.");
  if (input.resumeSource !== undefined && typeof input.resumeSource !== "boolean") return problem(400, "invalid_resume_source", "The resume-source check is invalid.");
  if (input.resumeSource && !input.sourceId) return problem(400, "resume_source_required", "Resume must identify the previously watched source.");
  if (input.delivery !== undefined && input.delivery !== "torbox-direct" && input.delivery !== "novi") return problem(400, "invalid_delivery", "Choose direct TorBox or Novi delivery.");
  if (!input.deviceId) return problem(400, "device_required", "Register a playback device first.");
  const resolved = await Promise.all([new D1LibraryItemRepository(database).get(itemId(canonicalId)), getDevice(database, user.id, input.deviceId), createDefaultMediaSourceManager(database).resolve({ itemId: itemId(canonicalId), ...(input.sourceId ? { sourceId: input.sourceId } : {}) }, { userId: user.id, signal: request.signal })]).catch((error: unknown) => {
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
  if (deploymentMode() === "cloud" && (source.provider !== "torbox" || input.delivery === "novi")) return unsupportedCloudResponse();
  const playSessionId = `session_${crypto.randomUUID().replaceAll("-", "")}`;
  const worker = new LocalLibraryClient(correlationId);
  let handle: Awaited<ReturnType<LocalLibraryClient["openSource"]>> | null = null;
  let row: { providerKey: string } | null = null;
  let remoteInput: string | undefined;
  let planningSource = source;
  const introConfig = item.kind === "episode" ? process.env.NOVI_EPISODE_INTROS : undefined;
  const creditsConfig = item.kind === "episode" ? process.env.NOVI_EPISODE_CREDITS : undefined;
  let intro = reviewedIntro(introConfig, canonicalId, source.id);
  let credits = reviewedCredits(creditsConfig, canonicalId, source.id, "original");
  let sourceRange: DynamicRange = "unknown";
  let plan: Awaited<ReturnType<typeof planPlayback>> | null = null;
  let sessionCreated = false;
  let appleRemux = false;
  try {
    if (database && cloudSourcesEnabled() && !cloudPlaybackEnabled()) {
      const identity = await sourceRecord(database, source.id, true); if (!identity) throw new SourceStorageError();
      await database.batch([...catalogIdentityStatements(database, [{ id: item.id, kind: item.kind, preferred_title: item.preferredTitle, sort_title: item.sortTitle, state: item.state }]), ...sourceIdentityStatements(database, [identity])]);
    }
    if (source.provider === "torbox" && input.delivery !== "novi" && (await loadTorBoxPlaybackSettings(database)).directStreamingEnabled) {
      row = await sourceOwnership(database, source.id);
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
      const providerStreaming = input.providerStreaming === true || !originalAllowed && (!manualPlayback || manualProviderAvailable);
      const sourceCodec = videoCodecHint(direct.fileName ?? "") ?? videoCodecHint(direct.releaseName ?? "");
      const verifyProviderOutput = !manualPlayback && (input.providerStreaming === true || Boolean(sourceCodec && !device.profile.directPlayProfiles.some(profile => profile.videoCodecs.includes(sourceCodec))));
      if (verifyProviderOutput && !device.profile.directPlayProfiles.some(profile => profile.videoCodecs.includes("h264") && profile.audioCodecs?.includes("aac"))) return problem(409, "direct_source_incompatible", "This device does not advertise the verified H.264/AAC output profile.");
      if (providerStreaming) {
        if ((!manualPlayback && !directFormatAllowed(direct.fileName ?? source.displayName, { directOnly: true, providerStreaming: true, deviceProfile: device.profile }, direct.releaseName ?? source.displayName)) || !await new TorBoxClient().supportsWebStreaming()) return problem(409, "direct_source_incompatible", "This version needs TorBox Pro compatible streaming or a different browser-compatible copy.");
        direct = await getGuardedTorBoxSource(identity.id, identity.fileId, { consumer: playSessionId, providerStreaming: true, verifyProviderOutput, kind: identity.kind });
        if (verifyProviderOutput && !direct.providerOutput) return problem(503, "torbox_output_unavailable", "TorBox output verification is temporarily unavailable.");
        if (direct.providerOutput && (direct.providerOutput.width > device.profile.maxWidth || direct.providerOutput.height > device.profile.maxHeight)) return problem(409, "direct_source_incompatible", "The provider stream exceeds this device's verified resolution limit.");
      }
      assertBrowserSafeTorBoxUrl(direct.url);
      // Provider conversion is inspected with a bounded stream prefix; raw direct
      // delivery still relies on the browser for actual decoding acceptance.
      const video = planningSource.streams.find((stream) => stream.type === "video");
      const audio = planningSource.streams.find((stream) => stream.type === "audio" && stream.isDefault) ?? planningSource.streams.find((stream) => stream.type === "audio");
      plan = {
        ...(direct.providerOutput ? { providerOutputVerified: true } : {}),
        sourcePreparation: await versionAccountScope().then(async accountScope => accountScope ? { accountScope, deviceKey: await playbackDeviceKey(device.id, device.profile) } : undefined),
        id: `plan_${playSessionId}`, signature: `torbox-direct:${playSessionId}`,
        method: direct.providerOutput?.inputVideoCodec === "hevc" ? "video-transcode" : providerStreaming ? "remux" : "direct-play", sourceId: source.id, deviceProfileId: device.profile.id,
        selectedVideoStream: video?.index ?? null, selectedAudioStream: audio?.index ?? null, selectedSubtitleStream: null,
        outputContainer: providerStreaming ? "mpegts" : source.container ?? "unknown", protocol: providerStreaming ? "hls-ts" : "file",
        video: { action: direct.providerOutput?.inputVideoCodec === "hevc" ? "transcode" : providerStreaming ? "provider" : "copy", codec: direct.providerOutput?.videoCodec ?? video?.codec ?? null }, audio: { action: providerStreaming ? "provider" : "copy", codec: direct.providerOutput?.audioCodec ?? audio?.codec ?? null },
        subtitle: { action: "none", codec: null }, maxBitRate: 0, reasons: [], hardwarePreference: "auto", renditions: [],
      };
      const sessions = new D1PlaybackSessionRepository(database);
      const session = await sessions.create({ id: playSessionId, userId: user.id, deviceId: device.id, itemId: canonicalId, sourceId: source.id, plan, positionSeconds: input.startPositionSeconds ?? 0 });
      if (!session) throw new Error("Playback session could not be created.");
      sessionCreated = true;
      await sessions.transition(playSessionId, user.id, "ready");
      const deliveryIntro = providerStreaming ? reviewedIntro(introConfig, canonicalId, source.id, "torbox-provider") : intro;
      const deliveryCredits = providerStreaming ? reviewedCredits(creditsConfig, canonicalId, source.id, "torbox-provider") : credits;
      return Response.json({
        durationSeconds: planningSource.durationSeconds, playSessionId, correlationId, state: "ready",
        ...(deliveryIntro || deliveryCredits ? { episodeMarkers: { intro: deliveryIntro, credits: deliveryCredits } } : {}),
        delivery: "torbox-direct", providerStreaming, refreshAfterSeconds: directLinkRefreshSeconds(direct.expiresAt),
        selectedSourceId: source.id, videoCodecHint: providerStreaming ? null : videoCodecHint(direct.fileName ?? "") ?? videoCodecHint(direct.releaseName ?? source.displayName), method: plan.method, streamUrl: direct.url.toString(), masterPlaylistUrl: null,
        audioStreams: [], subtitleStreams: [], selectedAudioStreamIndex: audio?.index ?? null, selectedSubtitleStreamIndex: null,
        reasons: [], qualityOptions: ["auto", "original"],
        // TorBox metadata describes the input file; the guarded URL may be a lower-resolution conversion.
        sourceVideo: sourceResolution([video, direct.providerOutput], [direct.fileName, direct.releaseName, source.displayName]),
      }, { status: 201, headers: { "cache-control": "private, no-store", "x-novi-request-id": correlationId } });
    }
    if (!database) return problem(503, "worker_storage_unavailable", "Worker storage is required for Novi delivery.");
    // Jellyfin-style playback decisions require real stream facts. Transient
    // TorBox sources have only a filename at registration time, so probe the
    // opened provider URL once before choosing Direct Play/remux/transcode.
    if (source.provider === "torbox" && (!source.streams.length || input.resumeSource)) {
      row = await sourceOwnership(database, source.id);
      remoteInput = await torboxInput(row.providerKey);
      handle = await worker.openSource({ provider: source.provider, providerKey: row.providerKey, sourceId: source.id, sessionId: playSessionId, supportsRange: source.supportsRange, input: remoteInput });
      try {
        const probe = await worker.probeSource(handle.handleId);
        planningSource = applyProbe(source, probe);
        if (item.kind === "episode") {
          intro ??= introFromChapters(probe);
          credits ??= finalCreditsFromChapters(probe);
        }
        appleRemux = input.resumeSource === true && resumeNeedsAppleRemux(device.platform,probe.streams);
        sourceRange = dynamicRangeFromProbe(probe.streams);
        await saveProbe(database, planningSource, probe);
      } catch (error) { if (error instanceof SourceStorageError) throw error; /* The safe incomplete-probe plan below still transcodes unknown codecs. */ }
    }
    const videoItem = item.kind !== "audiobook" && item.kind !== "chapter";
    if (videoItem && source.provider !== "torbox") {
      const rows = await sourceStreamRecords(database, source.id);
      sourceRange = dynamicRangeFromProbe(rows.map((row) => ({ codecType: row.codec_type, colorTransfer: row.color_transfer as string | null })));
    }
    if (!videoItem) sourceRange = "sdr";
    else if (sourceRange === "unknown") sourceRange = dynamicRangeHint(source.displayName);
    if (sourceRange !== "unknown" && sourceRange !== "sdr") {
      let preference;
      try { preference = await readAccountStreamingProfile(user.id); }
      catch { throw new PlaybackPlanningError("Novi could not confirm your HDR preference. Try playback again shortly.", [{ code: "dynamic-range-incompatible" }]); }
      if (!acceptsDynamicRange(sourceRange, preference.hdrPreference, device.profile)) throw new PlaybackPlanningError("This file's HDR format does not match your device or preference. Close the player and use Watch Now to find a compatible release.", [{ code: "dynamic-range-incompatible" }]);
    }
    const settings = await loadPlaybackSettings(database);
    // Remote sources use one rendition to keep software work bounded, but Auto
    // retains the source resolution within the actual device and server limits.
    plan = await planPlayback(planningSource, device.profile, { ...input, ...(appleRemux ? { allowDirectPlay:false } : {}) }, { maxBitRate: settings.maximumBitRate, hardwarePreference: settings.hardwareAcceleration, adaptiveHls: settings.adaptiveHls && source.provider !== "torbox" });
    if (sourceRange !== "unknown" && sourceRange !== "sdr" && plan.video.action === "transcode") throw new PlaybackPlanningError("HDR video conversion is not supported. Choose Prefer SDR in User Settings and use Watch Now to select another release.", [{ code: "hdr-conversion-unavailable" }]);
    if (plan.subtitle.action === "burn-in") {
      if (handle) await worker.releaseSource(handle.handleId, playSessionId).catch(() => null);
      return problem(409, "subtitle_burn_in_unavailable", "This embedded subtitle track requires burn-in, which Novi does not support yet. Select external subtitles or turn embedded subtitles off and try again.");
    }
    const sessions = new D1PlaybackSessionRepository(database);
    const session = await sessions.create({ id: playSessionId, userId: user.id, deviceId: device.id, itemId: canonicalId, sourceId: source.id, plan, positionSeconds: input.startPositionSeconds ?? 0 });
    if (!session) throw new Error("Playback session could not be created.");
    sessionCreated = true;
    await sessions.transition(playSessionId, user.id, "opening");
    if (plan.method !== "direct-play") {
      row ??= await sourceOwnership(database, source.id);
      if (source.provider === "torbox") remoteInput ??= await torboxInput(row.providerKey);
      if (source.provider === "r2") throw new PlaybackPlanningError("R2 sources currently require Direct Play on this server.", [{ code: "source-requires-opening" }]);
      try {
        handle ??= await worker.openSource({ provider: source.provider, providerKey: row.providerKey, sourceId: source.id, sessionId: playSessionId, supportsRange: source.supportsRange, ...(remoteInput ? { input: remoteInput } : {}) });
        const executionPlan = playbackWorkerPlan(plan, planningSource.durationSeconds); const weight = transcodeWeight(planningSource);
        const job = await worker.subscribeTranscode({ handleId: handle.handleId, signature: plan.signature, sessionId: playSessionId, weight, plan: executionPlan });
        await new D1TranscodeRepository(database).subscribe({ id: job.id, signature: plan.signature, sourceId: source.id, sessionId: playSessionId, state: job.state, weight, plan: executionPlan, artifactPrefix: plan.signature });
        await sessions.attachRuntimeResources(playSessionId, user.id, { sourceHandleId: handle.handleId, transcodeJobId: job.id });
      } catch (error) {
        await new D1ActivityRepository(database).append({ id: crypto.randomUUID(), severity: "error", category: "playback-server", eventType: "playback.session.open-failed", userId: user.id, deviceId: device.id, itemId: canonicalId, sessionId: playSessionId, taskRunId: null,
          message: "Media worker could not open playback.", detail: { method: plan.method, errorCode: error instanceof LocalLibraryError ? error.code : error instanceof PlaybackPlanningError ? "playback_not_supported" : "worker_open_failed", status: error instanceof LocalLibraryError ? error.status : null }, createdAt: new Date().toISOString() }).catch(() => undefined);
        await sessions.transition(playSessionId, user.id, "failed", error instanceof PlaybackPlanningError ? "playback_not_supported" : "media_worker_open_failed").catch(() => null);
        await new D1TranscodeRepository(database).release(playSessionId).catch(() => null);
        await Promise.allSettled([worker.releaseTranscode(plan.signature, playSessionId), ...(handle ? [worker.releaseSource(handle.handleId, playSessionId)] : [])]);
        throw error;
      }
    } else if (handle) {
      await worker.releaseSource(handle.handleId, playSessionId).catch(() => null); handle = null;
    }
    const tokenTtlSeconds = 4 * 60 * 60; const token = await issuePlaybackToken(playSessionId, user.id, tokenTtlSeconds, { deviceId: device.id, revision: session.tokenRevision }); const query = `?token=${encodeURIComponent(token)}`;
    return Response.json({ delivery: "novi", durationSeconds: planningSource.durationSeconds, ...(intro || credits ? { episodeMarkers: { intro, credits } } : {}), playSessionId, correlationId, state: "opening", expiresAt: new Date(Date.now() + tokenTtlSeconds * 1_000).toISOString(), selectedSourceId: source.id, method: plan.method, streamUrl: plan.method === "direct-play" ? `/api/v1/playback/sessions/${playSessionId}/stream${query}` : null, masterPlaylistUrl: plan.method === "direct-play" ? null : `/api/v1/playback/sessions/${playSessionId}/master.m3u8${query}`, audioStreams: planningSource.streams.filter((stream) => stream.type === "audio"), subtitleStreams: planningSource.streams.filter((stream) => stream.type === "subtitle"), selectedAudioStreamIndex: plan.selectedAudioStream, selectedSubtitleStreamIndex: plan.selectedSubtitleStream, reasons: plan.reasons, qualityOptions: ["auto", "original", 1080, 720, 480], sourceVideo: sourceResolution([planningSource.streams.find((stream) => stream.type === "video")], [source.displayName]) }, { status: 201, headers: { "cache-control": "private, no-store", "x-novi-request-id":correlationId } });
  } catch (error) {
    if (handle && (!sessionCreated || !plan)) await worker.releaseSource(handle.handleId, playSessionId).catch(() => null);
    if (error instanceof PlaybackPlanningError) return problem(409, "playback_not_supported", error.message, { reasons: error.reasons });
    if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly.");
    if (error instanceof TorBoxClientError || error instanceof TorBoxStreamGuardError || error instanceof LocalLibraryError) return problem(error.status, error.code, error.message, { ...((error instanceof TorBoxClientError || error instanceof TorBoxStreamGuardError) && error.retryAfter ? { retryAfterSeconds:error.retryAfter } : {}) });
    return problem(500, "playback_session_failed", "Novi could not create the playback session.");
  }
}
function transcodeWeight(source: Awaited<ReturnType<ReturnType<typeof createDefaultMediaSourceManager>["resolve"]>>[number]) { const video = source.streams.find((stream) => stream.type === "video"); if ((video?.height ?? 0) > 2160 || (video?.bitDepth ?? 8) > 8) return 4; if ((video?.height ?? 0) > 1080) return 3; return 1; }
async function sourceOwnership(database: D1Database | undefined, id: string) { const row = await sourceRecord(database, id, true); if (!row) throw new Error("Playback source ownership is unavailable."); return { providerKey: row.provider_key }; }
async function saveProbe(database: D1Database | undefined, source: MediaSource, probe: Awaited<ReturnType<LocalLibraryClient["probeSource"]>>) {
  await updateSourceProbe(database, source.id, { container: source.container, size: source.size, duration_seconds: source.durationSeconds, overall_bit_rate: source.overallBitRate, probe_version: source.probeVersion }, probeStreamRecords(source.id, probe.streams));
}
async function torboxInput(providerKey: string) {
  const identity = parseTorBoxSourceKey(providerKey); if (!identity) throw new Error("TorBox source identity is invalid.");
  const client = new TorBoxClient(); let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return (await client.getStreamSource(identity.id, identity.fileId, identity.kind)).url.toString(); }
    catch (error) {
      lastError = error;
      const retryable = error instanceof TorBoxClientError && (error.status >= 500 || error.status === 429);
      if (!retryable || error instanceof TorBoxClientError && error.retryAfter || attempt === 2) throw error;
      await new Promise((resolveWait) => setTimeout(resolveWait, 250 * 2 ** attempt));
    }
  }
  throw lastError;
}
function applyProbe(source: MediaSource, probe: Awaited<ReturnType<LocalLibraryClient["probeSource"]>>): MediaSource {
  const validTypes = new Set<MediaStreamType>(["video", "audio", "subtitle", "attachment", "data"]);
  const streams: MediaStream[] = probe.streams.filter((stream) => validTypes.has(stream.codecType as MediaStreamType)).map((stream) => ({ id: `${source.id}:probe:${stream.index}`, sourceId: source.id, index: stream.index, type: stream.codecType as MediaStreamType, codec: stream.codecName, profile: stream.profile, level: stream.level ?? null, bitRate: stream.bitRate ?? null, bitDepth: stream.bitDepth ?? null, width: stream.width, height: stream.height, frameRate: stream.frameRate ?? null, channels: stream.channels, sampleRate: stream.sampleRate ?? null, language: stream.language ?? null, title: stream.title ?? null, isDefault: stream.default === true, isForced: stream.forced === true, isHearingImpaired: stream.hearingImpaired === true, isAttachment: stream.codecType === "attachment" }));
  return { ...source, container: normalizedProbeContainer(probe.format) || source.container, size: probe.size ?? source.size, durationSeconds: probe.duration, overallBitRate: probe.bitRate ?? null, probeVersion: 2, streams };
}
function normalizedProbeContainer(value: string | null) { const formats = value?.toLowerCase().split(",") ?? []; const first = formats[0] || null; return formats.includes("mp4") ? "mp4" : formats.includes("webm") ? "webm" : first === "matroska" ? "mkv" : first === "quicktime" ? "mov" : first; }
