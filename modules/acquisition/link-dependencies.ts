import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient } from "../tvdb/client.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";
import { publishLink, publishPackPicks, readSavedLinks, recordCurationCheck, type StalePick } from "./curated-torrents.ts";
import { episodeKey, type LinkDependencies, type LinkEpisode, type LinkJobParams, type LinkTitle } from "./link-finder.ts";
import { finishLinkRequest, recordLinkRequest } from "./link-requests.ts";
import { consolidatePacks } from "./pack-consolidation.ts";
import { packDependencies } from "./pack-dependencies.ts";
import { searchCachedLink, type AcquisitionInput } from "./service.ts";
import { englishTitleAliases } from "./title-aliases.ts";
import { versionAccountScope } from "./version-store.ts";

/** Saved links for these keys, split by whether TorBox still has the release cached. */
async function savedLinks(params: LinkJobParams, keys: number[]) {
  const { picks, manual } = await readSavedLinks(params, params.account, keys);
  const relevant = picks.filter(pick => pick.coverage.some(key => keys.includes(key)));
  const cached = relevant.length ? await new TorBoxClient().cachedHashes(relevant.map(pick => pick.hash)) : new Set<string>();
  const stale: StalePick[] = relevant.filter(pick => !cached.has(pick.hash));
  const covered = keys.filter(key => manual.includes(key) || relevant.some(pick => cached.has(pick.hash) && pick.coverage.includes(key)));
  return { covered, stale };
}

function acquisitionInput(params: LinkJobParams, title: LinkTitle, episode: LinkEpisode | null): AcquisitionInput {
  const label = episode ? ` S${String(episode.season).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}` : title.year ? ` ${title.year}` : "";
  return {
    mediaType: params.mediaType, tvdbId: params.tvdbId, title: title.title, titleAliases: title.titleAliases, year: title.year, imdbId: title.imdbId,
    isAnime: title.isAnime, season: episode?.season ?? null, episode: episode?.episode ?? null, absoluteEpisode: episode?.absolute ?? null,
    episodeName: episode?.name ?? null, runtimeMinutes: episode?.runtimeMinutes ?? title.runtimeMinutes, seasonEpisodeCount: episode?.seasonEpisodes ?? null,
    scope: "background link", query: `${title.title}${label}`, streamingProfile: params.profile,
  };
}

/** The link finder's real I/O. */
export function linkDependencies(params: LinkJobParams): LinkDependencies {
  return {
    account: () => versionAccountScope(),
    async title({ mediaType, tvdbId }) {
      const client = new TvdbClient();
      const detail = await client.getTitle(mediaType, tvdbId);
      const translation = await client.englishTranslation(mediaType, tvdbId).catch(() => null);
      const aired = detail.seasons.filter(season => season.seasonNumber > 0).flatMap(season => {
        const episodes = season.episodes.filter(entry => entry.episodeNumber > 0 && entry.aired && !isUpcomingRelease({ releaseDate: entry.aired }));
        return episodes.map((entry): LinkEpisode => ({ season: entry.seasonNumber, episode: entry.episodeNumber, name: entry.name, absolute: entry.absoluteNumber,
          runtimeMinutes: entry.runtimeMinutes ?? detail.runtime, seasonEpisodes: episodes.length }));
      });
      return { title: detail.name, titleAliases: englishTitleAliases(detail.name, translation), year: detail.year, imdbId: detail.imdbId,
        isAnime: detail.genres.some(genre => genre.toLowerCase() === "anime"), runtimeMinutes: detail.runtime,
        released: !isUpcomingRelease(detail), ended: /^ended$/i.test(detail.status ?? ""), aired };
    },
    async covered(keys) { return (await savedLinks(params, keys)).covered; },
    async pack(season, steps) {
      const pack = { account: params.account, tvdbId: params.tvdbId, season, profile: params.profile, linkOnly: true };
      await consolidatePacks(pack, {
        ...packDependencies(pack),
        // A pack TorBox no longer has cached must not count as covering the season.
        async picks(_tvdbId, preset) {
          const packs = (await readSavedLinks(params, params.account, [])).picks.filter(pick => pick.preset === preset && pick.scope % 10000 === 0);
          const cached = packs.length ? await new TorBoxClient().cachedHashes(packs.map(pick => pick.hash)) : new Set<string>();
          return packs.filter(pick => cached.has(pick.hash));
        },
        // Nothing is added or retired, so the multi-megabyte account listing is not needed.
        downloads: async () => [],
        adopt: ({ release, picks, score }) => publishPackPicks(params.tvdbId, params.profile.preset, release, picks, score),
        // The nightly pack catch-up is for seasons someone watched; it adds packs to TorBox.
        recordStart: undefined, recordFinish: undefined,
      }, steps);
    },
    async search(title, episode) {
      const input = acquisitionInput(params, title, episode), key = episode ? episodeKey(episode) : 0;
      const result = await searchCachedLink(input, params.source === "playback");
      if (result.state === "busy") return result;
      if (result.state === "found") {
        const { stale } = await savedLinks(params, [key]);
        await publishLink(params, params.account, key, params.profile.preset, result.release, result.score, stale);
      }
      await recordCurationCheck(params, key, params.profile.preset, result.state === "found" ? "linked" : "nothing");
      return { state: result.state === "found" ? "linked" : "none" };
    },
    recordStart: recordLinkRequest,
    recordFinish: finishLinkRequest,
  };
}
