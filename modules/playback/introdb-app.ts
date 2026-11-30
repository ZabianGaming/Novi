import type { IntroMarker } from "./intro-markers.ts";
import { communityIntroForRuntime, type CommunityIntroReference } from "./theintrodb.ts";

export const INTRODB_APP_PROVIDER = "introdb-app";
interface Coordinates { imdbId: string; season: number; episode: number }
type Segment = { startMs: number; endMs: number };
type Failure = { status: "unavailable"; reason: "http" | "cooldown" | "transport" | "invalid-response";
  httpStatus?: number; retryAfterSeconds?: number; retryAt?: number; fromCache?: true };
type Candidate = { status: "candidate"; segment: Segment } | { status: "no-data" | "ambiguous" } | Failure;
type Lookup = Exclude<Candidate, { status: "candidate" }> | { status: "version-mismatch" }
  | { status: "matched"; intro: IntroMarker; reference: CommunityIntroReference };

const cache = new Map<string, { result: Candidate; expiresAt: number }>();
let cooldownUntil = 0;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function segment(value: unknown): Segment | undefined {
  if (!record(value) || typeof value.start_ms !== "number" || typeof value.end_ms !== "number" ||
      !Number.isFinite(value.start_ms) || !Number.isFinite(value.end_ms) || value.start_ms < 0 || value.end_ms <= value.start_ms) return;
  return { startMs: value.start_ms, endMs: value.end_ms };
}

function parseCandidate(payload: unknown, { imdbId, season, episode }: Coordinates): Candidate {
  if (!record(payload) || payload.imdb_id !== imdbId || payload.media_type !== "tv" ||
      payload.season !== season || payload.episode !== episode) return { status: "ambiguous" };
  if (payload.no_intro === true || payload.intro === null) return { status: "no-data" };
  const intro = segment(payload.intro);
  const recap = segment(payload.recap);
  if (!intro || intro.endMs - intro.startMs < 5_000 || intro.endMs - intro.startMs > 120_000 ||
      (recap && recap.startMs < intro.endMs && recap.endMs > intro.startMs)) return { status: "ambiguous" };
  return { status: "candidate", segment: intro };
}

function forRuntime(candidate: Candidate, durationMs: number): Lookup {
  if (candidate.status !== "candidate") return candidate;
  const reference = { startSeconds: candidate.segment.startMs / 1000, endSeconds: candidate.segment.endMs / 1000,
    durationSeconds: durationMs / 1000, allowApproximation: false };
  const match = communityIntroForRuntime(reference, durationMs);
  return match ? { status: "matched", intro: match.intro, reference } : { status: "version-mismatch" };
}

/** IntroDB.app supplies episode ranges. Validate bounds against each file on use. */
export async function lookupIntroDbApp(episode: Coordinates, durationMs: number, send: typeof fetch = fetch): Promise<Lookup> {
  const { imdbId, season, episode: number } = episode;
  if (!/^tt\d{7,10}$/.test(imdbId)) return { status: "no-data" };
  const key = `${imdbId}:${season}:${number}`, now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.result.status === "unavailable" ? {
    ...cached.result, fromCache: true,
    retryAt: cached.result.retryAt === undefined ? undefined : Math.max(cached.result.retryAt, cooldownUntil),
  } : forRuntime(cached.result, durationMs);
  if (now < cooldownUntil) return { status: "unavailable", reason: "cooldown", retryAt: cooldownUntil };
  const url = new URL("https://api.introdb.app/segments");
  url.search = new URLSearchParams({ imdb_id: imdbId, season: String(season), episode: String(number) }).toString();
  let result: Candidate;
  try {
    const response = await send(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(4000) });
    if (response.ok) {
      try { result = parseCandidate(await response.json(), episode); }
      catch { result = { status: "unavailable", reason: "invalid-response", retryAt: Date.now() + 60_000 }; }
    } else if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      result = { status: "no-data" };
    } else {
      const retry = response.headers.get("retry-after");
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : retry ? (Date.parse(retry) - Date.now()) / 1000 : NaN;
      const retryAfterSeconds = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : undefined;
      const transient = response.status === 429 || response.status >= 500;
      const retryAt = transient ? Date.now() + Math.max(60, retryAfterSeconds ?? 0) * 1000 : undefined;
      if (response.status === 429 && retryAt !== undefined) cooldownUntil = retryAt;
      await response.body?.cancel().catch(() => undefined);
      result = { status: "unavailable", reason: "http", httpStatus: response.status, retryAfterSeconds, retryAt };
    }
  } catch { result = { status: "unavailable", reason: "transport", retryAt: Date.now() + 60_000 }; }
  const ttl = result.status === "candidate" ? 3_600_000 : result.status === "unavailable" ? 30_000 : 600_000;
  cache.delete(key);
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, { result, expiresAt: Date.now() + ttl });
  return forRuntime(result, durationMs);
}
