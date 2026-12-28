import type { StreamingProfile } from "../profiles/streaming-profile.ts";
import type { StepRunner } from "./pack-consolidation.ts";

/**
 * The background link finder. It saves a link to a release TorBox already has
 * cached, so pressing Play later needs no live search. Two things start it:
 * - "list": the nightly task, for titles on Watchlists and playlists;
 * - "playback": a viewer pressed Play while search sources were busy.
 * Nothing is added to TorBox: playback adds the saved release when it is used.
 * All I/O is injected so the decisions are tested without Cloudflare.
 */
export interface LinkJobParams {
  account: string; mediaType: "movie" | "series"; tvdbId: number;
  /** The episode to start from (0 for a movie). */
  season: number; episode: number;
  profile: StreamingProfile; source: "list" | "playback";
  /** Spreads a nightly batch out so search sources see little load at once. */
  delaySeconds?: number;
}
export interface LinkEpisode { season: number; episode: number; name: string | null; absolute: number | null; runtimeMinutes: number | null; seasonEpisodes: number }
export interface LinkTitle {
  title: string; titleAliases: string[]; year: string | null; imdbId: string | null; isAnime: boolean; runtimeMinutes: number | null;
  released: boolean; ended: boolean;
}
export type LinkSearch = { state: "linked" | "none" } | { state: "busy"; retryAfter: number };
export type LinkOutcome = "linked" | "partial" | "nothing" | "busy" | "unreleased" | "account-changed";

export interface LinkDependencies {
  account(): Promise<string | null>;
  title(params: LinkJobParams): Promise<LinkTitle & { aired: LinkEpisode[] }>;
  /** Which of these keys (0 for a movie, else season * 10000 + episode) already have a working saved link. */
  covered(keys: number[]): Promise<number[]>;
  /** Looks for a pack holding this season and saves its link. Best effort. */
  pack(season: number, steps: StepRunner): Promise<void>;
  /** One full search for one movie or episode; saves the link it finds. */
  search(title: LinkTitle, episode: LinkEpisode | null): Promise<LinkSearch>;
  recordStart(params: LinkJobParams): Promise<void>;
  recordFinish(params: LinkJobParams, outcome: LinkOutcome, ended: boolean | null): Promise<void>;
}

/** Episodes of a listed show kept ready ahead of the viewer. */
export const LINK_AHEAD = 3;
/** A viewer is waiting, so retry for about eight hours. Lists get another night. */
export const RETRY_WAITS = { playback: [60, 300, 900, 1800, 3600, 7200, 14400], list: [300, 900] } as const;

export const episodeKey = (entry: { season: number; episode: number }) => entry.season * 10000 + entry.episode;
/** Matches novi_link_requests.scope. */
export const linkScope = (params: Pick<LinkJobParams, "mediaType" | "source" | "season" | "episode">) =>
  params.mediaType === "series" && params.source === "playback" ? episodeKey(params) : 0;

export async function findLinks(params: LinkJobParams, deps: LinkDependencies, steps: StepRunner) {
  if (params.source === "playback") await steps.run("Record request", () => deps.recordStart(params));
  if (params.delaySeconds) await steps.sleep("Wait for a turn", params.delaySeconds);
  const facts: { ended: boolean | null } = { ended: null };
  const outcome = await find(params, deps, steps, facts);
  await steps.run("Record outcome", () => deps.recordFinish(params, outcome, facts.ended));
  return outcome;
}

async function find(params: LinkJobParams, deps: LinkDependencies, steps: StepRunner, facts: { ended: boolean | null }): Promise<LinkOutcome> {
  const { accountOk, title, targets, packSeasons } = await steps.run("Load title", async () => {
    const accountOk = await deps.account() === params.account;
    const { aired, ...title } = await deps.title(params);
    const from = episodeKey(params);
    const targets = params.mediaType === "movie" ? []
      : params.source === "playback" ? aired.filter(entry => episodeKey(entry) === from)
      : aired.filter(entry => episodeKey(entry) >= from).sort((a, b) => episodeKey(a) - episodeKey(b)).slice(0, LINK_AHEAD);
    const seasons = [...new Set(targets.map(entry => entry.season))];
    return { accountOk, title, targets, packSeasons: seasons.filter(season => aired.filter(entry => entry.season === season).length > 1) };
  });
  facts.ended = title.ended;
  if (!accountOk) return "account-changed";
  if (params.mediaType === "movie" && !title.released) return "unreleased";
  // Everyone is caught up with the show, or a viewer picked an unaired episode.
  if (params.mediaType === "series" && !targets.length) return params.source === "list" ? "linked" : "unreleased";

  const wanted: Array<LinkEpisode | null> = params.mediaType === "movie" ? [null] : targets;
  const keyOf = (entry: LinkEpisode | null) => entry ? episodeKey(entry) : 0;
  const uncovered = async (name: string) => {
    const covered = new Set(await steps.run(name, () => deps.covered(wanted.map(keyOf))));
    return wanted.filter(entry => !covered.has(keyOf(entry)));
  };
  let missing = await uncovered("Check saved links");
  // A viewer waits for one episode; the pack finder runs once it plays.
  const packSeason = params.source === "list" ? missing.find(entry => entry && packSeasons.includes(entry.season))?.season : undefined;
  if (packSeason) {
    try { await deps.pack(packSeason, steps); } catch { /* Single episodes are still worth finding. */ }
    missing = await uncovered("Check saved links after pack search");
  }

  const waits = RETRY_WAITS[params.source];
  let notFound = 0;
  for (let attempt = 0; missing.length; attempt++) {
    const busy: typeof missing = [];
    let retryAfter = 0;
    for (const entry of missing) {
      const label = entry ? `S${entry.season}E${entry.episode}` : "movie";
      const result = await steps.run(`Search ${label}, attempt ${attempt + 1}`, () => deps.search(title, entry));
      if (result.state === "none") notFound++;
      else if (result.state === "busy") { busy.push(entry); retryAfter = Math.max(retryAfter, result.retryAfter); }
    }
    missing = busy;
    if (!missing.length || attempt >= waits.length) break;
    await steps.sleep(`Wait for search sources ${attempt + 1}`, Math.max(waits[attempt], retryAfter));
  }
  if (missing.length) return "busy";
  if (!notFound) return "linked";
  return notFound < wanted.length ? "partial" : "nothing";
}
