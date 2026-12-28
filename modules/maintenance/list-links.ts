import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";
import type { LinkJobParams } from "../acquisition/link-finder.ts";
import { normalizeStreamingProfile } from "../profiles/streaming-profile.ts";

/**
 * Finds saved links ahead of time for everything on Watchlists and people's own
 * playlists, and tries again for titles a viewer could not play while search
 * sources were busy. The rules live in novi_claim_due_link_requests (migration
 * 202612270001). Searching happens in the link finder Workflow; this task only
 * starts it, a few titles per tick, staggered, so sources see little load.
 */
export interface DueLinkRequest { media_type: "movie" | "series"; tvdb_id: number; season: number; episode: number; profile: unknown; source: "list" | "playback" }

export interface ListLinksSources {
  /** The TorBox account scope links are checked against; null when TorBox is not configured. */
  account(): Promise<string | null>;
  claim(account: string, limit: number, signal: AbortSignal): Promise<DueLinkRequest[]>;
  start(params: LinkJobParams): Promise<boolean>;
}

/** Most titles started in one night; the rest wait for the next. */
export const NIGHTLY_LINK_LIMIT = 80;
const STAGGER_SECONDS = 45;
/** The sweep runs at most two batches per 15-minute tick. */
const BATCHES_PER_TICK = 2;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

export const defaultListLinksSources: ListLinksSources = {
  async account() { return (await import("../acquisition/version-store.ts")).versionAccountScope(); },
  async claim(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_claim_due_link_requests", {
      p_server: serverId, p_account: account, p_owner_email: process.env.NOVI_OWNER_EMAIL?.trim().toLowerCase() || null, p_limit: limit,
    }).abortSignal(signal)) as DueLinkRequest[] ?? [];
  },
  async start(params) {
    const { requestLinkSearch } = await import("../acquisition/link-workflow-binding.ts");
    return await requestLinkSearch(params) === "started";
  },
};

export function createListLinksTask(sources: ListLinksSources = defaultListLinksSources): MaintenanceTask {
  return {
    key: "links.lists",
    name: "Find links for Watchlists and playlists",
    description: "Saves a link ahead of time for movies and shows on anyone's Watchlist or own playlists, so playing them does not depend on a live search.",
    conditions: `At most ${NIGHTLY_LINK_LIMIT} titles a night, newest additions first. Shows get a season or series pack, or else the next few unwatched episodes. Only releases already cached in TorBox are saved, and nothing is added to TorBox. Also retries titles that could not be played because search sources were busy.`,
    intervalDays: 1,
    batchLimit: 8,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const previous = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
      const sum = { started: count(previous.started), skipped: count(previous.skipped) };
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so links cannot be checked." };
      const due = await sources.claim(account, limit, signal);
      const offset = (sum.started + sum.skipped) % (limit * BATCHES_PER_TICK);
      for (const [index, item] of due.entries()) {
        signal.throwIfAborted();
        const started = await sources.start({ account, mediaType: item.media_type, tvdbId: item.tvdb_id, season: item.season, episode: item.episode,
          profile: normalizeStreamingProfile(item.profile), source: item.source, delaySeconds: (offset + index) * STAGGER_SECONDS });
        if (started) sum.started++; else sum.skipped++;
      }
      return due.length < limit || sum.started + sum.skipped >= NIGHTLY_LINK_LIMIT
        ? { outcome: "done", result: sum } : { outcome: "more", result: sum, cursor: sum };
    },
  };
}

export const listLinksTask = createListLinksTask();
