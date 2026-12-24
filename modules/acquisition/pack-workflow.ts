import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { assertCloudDeploymentIdentity } from "../deployment/profile.ts";
import { getPlaybackQuality } from "../profiles/search-profiles.ts";
import { normalizeStreamingProfile } from "../profiles/streaming-profile.ts";
import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient } from "../tvdb/client.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";
import { markSupersededTorrents, recordAddedTorrent } from "./added-torrents.ts";
import { publishPackPicks, readPackPicks, recordCurationCheck } from "./curated-torrents.ts";
import { consolidatePacks, type PackDependencies, type PackJobParams } from "./pack-consolidation.ts";
import { finishPackRequest, recordPackRequest } from "./pack-requests.ts";
import { searchWatchReleases } from "./prepared-search.ts";
import { rankEligibleReleases } from "./release-selection.ts";
import type { AcquisitionInput } from "./service.ts";
import { writeTorBoxFileReferences } from "./torbox-file-references.ts";
import { magnetInfoHash } from "./torrent-hash.ts";
import { versionAccountScope, versionItemKey } from "./version-store.ts";

/**
 * Background pack finder (issue #38). Started after playback begins; each step
 * runs in its own invocation, so searches never use playback's Workers Free
 * subrequest budget. Decisions live in pack-consolidation.ts.
 */
export class PackConsolidationWorkflow extends WorkflowEntrypoint<Record<string, unknown>, PackJobParams> {
  async run(event: WorkflowEvent<PackJobParams>, step: WorkflowStep) {
    const params = { ...event.payload, profile: normalizeStreamingProfile(event.payload.profile) };
    const ready = async () => { assertCloudDeploymentIdentity(); await hydrateRuntimeConfiguration(); };
    const torbox = () => new TorBoxClient();
    const deps: PackDependencies = {
      async show(tvdbId) {
        const title = await new TvdbClient().getTitle("series", tvdbId);
        const aired = title.seasons.filter(season => season.seasonNumber > 0).flatMap(season => season.episodes)
          .filter(episode => episode.episodeNumber > 0 && episode.aired && !isUpcomingRelease({ releaseDate: episode.aired }))
          .map(episode => ({ season: episode.seasonNumber, episode: episode.episodeNumber, runtimeMinutes: episode.runtimeMinutes ?? title.runtime }));
        return { title: title.name, year: title.year, imdbId: title.imdbId, isAnime: title.genres.some(genre => genre.toLowerCase() === "anime"),
          ended: /^ended$/i.test(title.status ?? ""), aired };
      },
      account: () => versionAccountScope(),
      picks: (tvdbId, preset) => readPackPicks(tvdbId, preset),
      downloads: () => torbox().listDownloads(),
      async search(show, season, query, kind) {
        const input = { mediaType: "series", tvdbId: params.tvdbId, title: show.title, year: show.year, imdbId: show.imdbId, isAnime: show.isAnime,
          season, episode: null, scope: "pack", query, streamingProfile: params.profile } satisfies AcquisitionInput;
        const { results } = await searchWatchReleases(input, query, false, undefined, kind, true);
        const profile = { ...await getPlaybackQuality(params.profile.preset), streaming: params.profile };
        return rankEligibleReleases(results, { ...input, cachedPackSearch: true }, profile, []).flatMap(candidate => {
          const hash = magnetInfoHash(candidate.sourceUrl ?? "");
          return hash ? [{ hash, magnet: candidate.sourceUrl!, title: candidate.title, size: candidate.size && candidate.size > 0 ? candidate.size : null }] : [];
        });
      },
      cachedFiles: (hashes) => torbox().cachedFiles(hashes, true),
      async add(release) {
        const job = await torbox().createTorrent(release.magnet, true);
        await recordAddedTorrent(job, { hash: release.hash }, "curated");
        const id = Number(job.jobId);
        return Number.isSafeInteger(id) && id > 0 ? id : null;
      },
      download: (id) => torbox().getDownload(id),
      async adopt({ release, picks, references, superseded, score }) {
        await writeTorBoxFileReferences(references.flatMap(reference => {
          const item_key = versionItemKey({ tvdbId: params.tvdbId, mediaType: "series", season: reference.season, episode: reference.episode });
          return item_key ? [{ item_key, hash: reference.hash, torrent_id: reference.torrentId, file_id: reference.fileId }] : [];
        }));
        await publishPackPicks(params.tvdbId, params.profile.preset, release, picks, score);
        await markSupersededTorrents(superseded);
      },
      recordStart: recordPackRequest,
      async recordFinish(request, outcome, ended) {
        await finishPackRequest(request, outcome, ended);
        if (outcome.state === "adopted" || outcome.reason === "no-pack") {
          await recordCurationCheck({ mediaType: "series", tvdbId: request.tvdbId }, request.season * 10000, request.profile.preset,
            outcome.state === "adopted" ? "linked" : "nothing");
        }
      },
    };
    return consolidatePacks(params, deps, {
      // Step results are plain JSON data; the cast bridges the generic runner type.
      run: (name, action) => step.do(name, { retries: { limit: 2, delay: "30 seconds", backoff: "exponential" } },
        (async () => { await ready(); return action(); }) as never) as never,
      sleep: (name, seconds) => step.sleep(name, `${seconds} seconds`),
    });
  }
}
