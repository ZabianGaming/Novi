import { D1ActivityRepository } from "../observability/activity-repository.ts";
import type { ActivityRecord } from "../observability/types.ts";
import type { IntroPreparationMeasurement } from "../playback/prepared-episode-intro.ts";
import type { AcquisitionInput, WatchState } from "./service.ts";
import { WATCH_RETRY_REASONS, WATCH_STAGE_MESSAGES, type WatchStage } from "./watch-progress.ts";

type TraceInput = Pick<AcquisitionInput, "tvdbId" | "mediaType" | "season" | "episode" | "userId" | "deviceId">;
export type NextEpisodeReason = "torbox-unconfigured" | "claim-denied" | "claim-unavailable" | "metadata-unavailable" | "no-aired-successor"
  | "deadline" | "device-unavailable" | "settings-unavailable" | "profile-unavailable" | "acquisition-failed" | "no-playable-source" | "preparation-busy";
type TraceOptions = { database?: D1Database; mode?: "acquire" | "resume" | "next-episode"; write?: (record: ActivityRecord) => Promise<void>; timeoutMs?: number; retryReason?: unknown; previousJobId?: unknown; startedAt?: number; sessionId?: string; fromItemId?: string };

/** One durable, allowlisted summary per selection; never store raw requests or provider responses. */
export function createWatchTrace(input: TraceInput, options: TraceOptions = {}) {
  const id = crypto.randomUUID(), started = options.startedAt ?? Date.now(), stages: Array<{ stage: WatchStage; elapsedMs: number }> = [];
  const mode = options.mode ?? "acquire";
  const retryReason = WATCH_RETRY_REASONS.find(reason => reason === options.retryReason);
  let discoveryQueries = 0, cacheChecks = 0, preparingRelease = false, sawAccount = false, finished = false;
  const elapsed = () => Math.max(0, Date.now() - started);
  const report = (stage: WatchStage) => {
    if (finished || !Object.hasOwn(WATCH_STAGE_MESSAGES, stage)) return;
    if (stage === "indexers") discoveryQueries++;
    if (stage === "cache") cacheChecks++;
    if (stage === "prepare") preparingRelease = true;
    if (stage === "account") sawAccount = true;
    if (stages.at(-1)?.stage !== stage && stages.length < 32) stages.push({ stage, elapsedMs: elapsed() });
  };
  const finish = async (result?: WatchState, outcome: "finished" | "failed" | "cancelled" | "skipped" = "finished", reason?: NextEpisodeReason,
    preparation?: { sourceReadyMs: number; intro: IntroPreparationMeasurement }) => {
    if (finished) return false;
    finished = true;
    const torbox = result?.streamHref?.match(/^\/watch\/(\d+)\/(\d+)(?:\?|$)/);
    const local = result?.streamHref?.match(/^\/watch\/local\/([a-zA-Z0-9_-]+)(?:\?|$)/);
    const numeric = (value: string | undefined) => value !== undefined && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
    const reusedAccountCopy = mode === "acquire" && result?.state === "ready" && Boolean(torbox) && sawAccount && !preparingRelease;
    const record: ActivityRecord = {
      id, severity: outcome === "failed" ? "warning" : "info", category: "playback-acquisition", eventType: `playback.acquisition.${outcome}`,
      userId: input.userId ?? null, deviceId: input.deviceId ?? null,
      itemId: input.mediaType === "movie" ? `item_movie_tvdb_${input.tvdbId}` : input.season != null && input.episode != null ? `item_series_tvdb_${input.tvdbId}_s${input.season}_e${input.episode}` : null,
      sessionId: options.sessionId ?? null, taskRunId: null, createdAt: new Date(started).toISOString(),
      message: mode === "next-episode" ? `Next-episode preparation ${outcome}.` : outcome !== "finished" ? `Playback selection ${outcome}.` : mode === "resume" ? "Verified a source for saved-playback resume." : reusedAccountCopy ? "Reused a playable TorBox account copy." : discoveryQueries ? "Playback selection completed after indexer discovery." : "Playback selection completed without indexer discovery.",
      detail: {
        attemptId: id, mode, elapsedMs: elapsed(), tvdbId: input.tvdbId, mediaType: input.mediaType, season: input.season ?? null, episode: input.episode ?? null,
        outcome, state: result?.state ?? null, indexersContacted: discoveryQueries > 0, discoveryQueries, cacheChecks, reusedAccountCopy, preparingRelease,
        selectedProvider: torbox ? "torbox" : local ? "local" : null,
        torrentId: numeric(torbox?.[1]), fileId: numeric(torbox?.[2]), assetId: local?.[1] ?? null,
        jobId: numeric(result?.jobId ?? undefined), stages,
        ...(retryReason ? { retryReason, previousJobId: typeof options.previousJobId === "string" ? numeric(options.previousJobId) : null } : {}),
        ...(mode === "next-episode" ? {
          fromItemId: options.fromItemId ?? null, reason: reason ?? null,
          ...(preparation ? { sourceReadyMs: preparation.sourceReadyMs, introPreparation: preparation.intro } : {}),
        } : {}),
      },
    };
    if (preparation && mode === "next-episode" && process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "preview") {
      console.info({ event: "playback.next_episode_intro", sessionId: record.sessionId, itemId: record.itemId,
        sourceReadyMs: preparation.sourceReadyMs, ...preparation.intro });
    }
    // Diagnostic outages must not turn a playable result into a playback error.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const write = options.write ?? (record => new D1ActivityRepository(options.database).append(record, true));
      await Promise.race([Promise.resolve().then(() => write(record)), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Trace write deadline.")), options.timeoutMs ?? 1500); })]);
      return true;
    } catch { return false; }
    finally { if (timer !== undefined) clearTimeout(timer); }
  };
  return { id, report, finish };
}
