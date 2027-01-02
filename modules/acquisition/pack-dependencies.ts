import { getPlaybackQuality } from "../profiles/search-profiles.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient } from "../tvdb/client.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";
import { markSupersededTorrents, recordAddedTorrent } from "./added-torrents.ts";
import { publishPackPicks, readPackPicks, recordCurationCheck } from "./curated-torrents.ts";
import type { PackDependencies, PackJobParams } from "./pack-consolidation.ts";
import { finishPackRequest, recordPackRequest } from "./pack-requests.ts";
import { searchWatchReleases } from "./prepared-search.ts";
import { rankEligibleReleases } from "./release-selection.ts";
import type { AcquisitionInput } from "./service.ts";
import { englishTitleAliases } from "./title-aliases.ts";
import { writeTorBoxFileReferences } from "./torbox-file-references.ts";
import { magnetInfoHash } from "./torrent-hash.ts";
import { versionAccountScope, versionItemKey } from "./version-store.ts";

/** The pack finder's real I/O, shared by its own Workflow and the link finder. */
export function packDependencies(params: PackJobParams): PackDependencies {
  const torbox = () => new TorBoxClient();
  return {
    async show(tvdbId) {
      const tvdb = new TvdbClient(), title = await tvdb.getTitle("series", tvdbId);
      const translation = await tvdb.englishTranslation("series", tvdbId).catch(() => null);
      const aired = title.seasons.filter(season => season.seasonNumber > 0).flatMap(season => season.episodes)
        .filter(episode => episode.episodeNumber > 0 && episode.aired && !isUpcomingRelease({ releaseDate: episode.aired }))
        .map(episode => ({ season: episode.seasonNumber, episode: episode.episodeNumber, runtimeMinutes: episode.runtimeMinutes ?? title.runtime }));
      return { title: title.name, titleAliases: englishTitleAliases(title.name, translation), year: title.year, imdbId: title.imdbId, isAnime: title.genres.some(genre => genre.toLowerCase() === "anime"),
        ended: /^ended$/i.test(title.status ?? ""), aired };
    },
    account: () => versionAccountScope(),
    picks: (tvdbId, preset) => readPackPicks(tvdbId, preset),
    downloads: () => torbox().listDownloads(),
    async search(show, season, query, kind) {
      const input = { mediaType: "series", tvdbId: params.tvdbId, title: show.title, titleAliases: show.titleAliases ? [...show.titleAliases] : undefined, year: show.year, imdbId: show.imdbId, isAnime: show.isAnime,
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
}
