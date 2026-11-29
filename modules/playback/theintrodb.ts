import { introMatchesTimeline, type IntroMarker } from "./intro-markers.ts";

type Episode = { series: number; season: number; episode: number };
export interface CommunityIntroReference extends IntroMarker { allowApproximation: boolean }
type Lookup = { status: "matched"; intro: IntroMarker; reference: CommunityIntroReference }
  | { status: "version-mismatch"; intro?: never; approximateIntro?: IntroMarker; reference?: CommunityIntroReference }
  | { status: "no-data" | "ambiguous"; intro?: never }
  | { status: "unavailable"; intro?: never; reason: "cooldown" | "timeout" | "transport" | "invalid-response" | "http";
      httpStatus?: number; providerDiagnostics?: Record<string, string | number | boolean>; fromCache?: true; retryAt?: number };
const closeRuntimeMs = 2_000;
const approximateRuntimeMs = 5_000;
const cache = new Map<string, { result: Lookup; expiresAt: number }>();
let backoffUntil = 0;
const quotaHeaders = {
  burstLimit: "x-ratelimit-limit", burstRemaining: "x-ratelimit-remaining", burstResetSeconds: "x-ratelimit-reset",
  dailyLimit: "x-usagelimit-limit", dailyRemaining: "x-usagelimit-remaining", dailyResetSeconds: "x-usagelimit-reset",
  mediaLimit: "x-usagelimit-specificmedia-limit", mediaRemaining: "x-usagelimit-specificmedia-remaining", mediaResetSeconds: "x-usagelimit-specificmedia-reset",
};
const providerErrorCodes = new Set(["rate_limit_exceeded", "usage_limit_exceeded", "daily_usage_limit_exceeded", "specific_media_usage_limit_exceeded"]);

async function readProviderErrorCode(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2048) { void reader.cancel().catch(() => undefined); return; }
      text += decoder.decode(value, { stream: true });
    }
    const payload: unknown = JSON.parse(text + decoder.decode());
    if (!isRecord(payload)) return;
    if (typeof payload.code === "string" && providerErrorCodes.has(payload.code)) return payload.code;
    if (payload.error === "Failed to check usage limits. Please try again later.") return "usage_limit_check_failed";
  } catch { /* Never replace the upstream HTTP status with a diagnostics error. */ }
  finally { reader.releaseLock(); }
}

async function providerFailureDiagnostics(response: Response, retrySeconds: number, authenticated: boolean) {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const responseFormat = contentType === "application/json" || contentType?.endsWith("+json") ? "json" : contentType === "text/html" ? "html" : "other";
  const detail: Record<string, string | number | boolean> = { responseFormat, authenticated };
  if (response.headers.get("cf-mitigated") === "challenge") detail.edgeChallenge = true;
  if (Number.isFinite(retrySeconds)) detail.retryAfterSeconds = Math.max(0, Math.ceil(retrySeconds));
  for (const [field, header] of Object.entries(quotaHeaders)) {
    const value = response.headers.get(header);
    if (value && /^\d{1,10}$/.test(value)) detail[field] = Number(value);
  }
  if (responseFormat === "json") {
    const code = await readProviderErrorCode(response);
    if (code) detail.errorCode = code;
  } else void response.body?.cancel().catch(() => undefined);
  return detail;
}

export function theIntroDbEpisode(itemId: string): Episode | null {
  const match = /^item_series_tvdb_([1-9]\d{0,11})_s(\d{1,6})_e(\d{1,6})$/.exec(itemId);
  return match ? { series: Number(match[1]), season: Number(match[2]), episode: Number(match[3]) } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** Reapply the same policy when the playback timeline differs from the TorBox
 * metadata used to prepare the reference. */
export function communityIntroForRuntime(reference: CommunityIntroReference, durationMs: number) {
  const difference = Math.abs(Math.round(reference.durationSeconds * 1000) - durationMs);
  if (difference > approximateRuntimeMs || reference.endSeconds > durationMs / 2000) return;
  const approximate = difference > closeRuntimeMs;
  if (approximate && !reference.allowApproximation) return;
  const { startSeconds, endSeconds } = reference;
  // Shorten the range so all clients add the same normal two-second lead-in.
  const intro = { startSeconds, endSeconds: endSeconds - Math.max(0, difference - closeRuntimeMs) / 1000, durationSeconds: durationMs / 1000 };
  if (introMatchesTimeline(intro, intro.durationSeconds)) return { intro, approximate };
}

export function matchTheIntroDb(payload: unknown, episode: Episode, durationMs: number): Lookup {
  if (!isRecord(payload) || payload.type !== "tv" || payload.tvdb_id !== episode.series || payload.season !== episode.season || payload.episode !== episode.episode) return { status: "ambiguous" };
  if (payload.intro == null || Array.isArray(payload.intro) && !payload.intro.length) return { status: "no-data" };
  const groupDuration = payload.group_duration_ms;
  if (typeof groupDuration !== "number" || !Number.isFinite(groupDuration) || groupDuration <= 0) return { status: "version-mismatch" };
  const difference = Math.abs(groupDuration - durationMs);
  if (difference > approximateRuntimeMs) return { status: "version-mismatch" };
  if (!Array.isArray(payload.intro) || payload.intro.length !== 1 || !isRecord(payload.intro[0])) return { status: "ambiguous" };
  const { start_ms, end_ms, confidence, submission_count } = payload.intro[0];
  const start = start_ms === null ? 0 : start_ms;
  if (typeof start !== "number" || typeof end_ms !== "number" || !Number.isFinite(start) || !Number.isFinite(end_ms) || start < 0 ||
      end_ms > Math.min(durationMs, groupDuration) / 2 || end_ms - start < 5_000 || end_ms - start > 120_000 ||
      typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0.9 || confidence > 1 ||
      typeof submission_count !== "number" || !Number.isInteger(submission_count) || submission_count < 2) return { status: "ambiguous" };
  const conflictsWithRecap = Array.isArray(payload.recap) && payload.recap.some(recap => isRecord(recap) &&
    (recap.start_ms === null || typeof recap.start_ms === "number" && recap.start_ms < end_ms) && typeof recap.end_ms === "number" && recap.end_ms > start);
  if (conflictsWithRecap) return { status: "ambiguous" };
  const reference = { startSeconds: start / 1000, endSeconds: end_ms / 1000, durationSeconds: groupDuration / 1000,
    allowApproximation: confidence >= 0.95 && submission_count >= 3 };
  const match = communityIntroForRuntime(reference, durationMs);
  if (!match) return { status: "version-mismatch" };
  return match.approximate ? { status: "version-mismatch", approximateIntro: match.intro, reference }
    : { status: "matched", intro: match.intro, reference };
}

/** Public, read-only episode lookup. Cache by public identity and full duration rather than a provider URL. */
export async function lookupTheIntroDb(episode: Episode, durationMs: number, send: typeof fetch = fetch, attempts: 1 | 2 = 2): Promise<Lookup> {
  const key = `${episode.series}:${episode.season}:${episode.episode}:${durationMs}`;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.result.status === "unavailable" ? {
    ...cached.result, fromCache: true,
    retryAt: cached.result.retryAt === undefined ? undefined : Math.max(cached.result.retryAt, backoffUntil),
  } : cached.result;
  if (now < backoffUntil) return { status: "unavailable", reason: "cooldown", retryAt: backoffUntil };
  const url = new URL("https://api.theintrodb.org/v4/media");
  url.search = new URLSearchParams({ tvdb_id: String(episode.series), season: String(episode.season), episode: String(episode.episode),
    duration_ms: String(durationMs), details: "true", merge_unknown: "false" }).toString();
  const apiKey = process.env.NOVI_THEINTRODB_API_KEY?.trim();
  const headers = { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };
  let result: Lookup = { status: "unavailable", reason: "transport" };
  const signal = AbortSignal.timeout(4_000);
  for (let attempt = 0; attempt < attempts && !signal.aborted; attempt++) {
    try {
      // Workers reject "error" before sending the request. "manual" preserves
      // the fixed provider destination and lets the status handling reject 3xx.
      const response = await send(url, { headers, redirect: "manual", signal });
      if (response.ok) {
        try {
          result = matchTheIntroDb(await response.json(), episode, durationMs);
          break;
        } catch {
          result = { status: "unavailable", reason: signal.aborted ? "timeout" : "invalid-response", httpStatus: response.status };
          continue;
        }
      }
      const retry = response.headers.get("retry-after");
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : retry ? (Date.parse(retry) - Date.now()) / 1000 : NaN;
      if (response.status === 429) {
        backoffUntil = Date.now() + (Number.isFinite(seconds) ? Math.min(86_400, Math.max(1, seconds)) : 60) * 1000;
      }
      const providerDiagnostics = response.status === 429 || response.status >= 500 || response.headers.get("cf-mitigated") === "challenge"
        ? await providerFailureDiagnostics(response, seconds, Boolean(apiKey)) : undefined;
      if (!providerDiagnostics) await response.body?.cancel();
      if (response.status === 404) result = { status: "no-data" };
      else result = { status: "unavailable", reason: "http", httpStatus: response.status, providerDiagnostics };
      if (response.status < 500 || retry) break;
    } catch {
      if (result.status !== "unavailable" || result.reason !== "http") result = { status: "unavailable", reason: signal.aborted ? "timeout" : "transport" };
    }
  }
  if (result.status === "unavailable" &&
      (result.reason !== "http" || result.httpStatus === 429 || (result.httpStatus ?? 0) >= 500)) {
    const requestedDelay = result.providerDiagnostics?.retryAfterSeconds;
    const delayMs = typeof requestedDelay === "number" ? requestedDelay * 1000 : 0;
    result.retryAt = Math.max(backoffUntil, Date.now() + Math.max(60_000, delayMs));
  }
  const ttl = result.status === "matched" ? 3_600_000 : result.status === "unavailable" ? 30_000 : 600_000;
  cache.delete(key);
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, { result, expiresAt: Date.now() + ttl });
  return result;
}
