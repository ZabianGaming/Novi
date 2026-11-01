import type { EpisodeDetail } from "@/modules/tvdb/client";
import type { EpisodeActionTarget } from "../acquisition-client";
export function tvEpisodeTarget(episode: EpisodeDetail): EpisodeActionTarget {
  return {kind:'episode',seasonNumber:episode.seasonNumber,episodeNumber:episode.episodeNumber,absoluteNumber:episode.absoluteNumber,episodeTvdbId:episode.tvdbId,episodeName:episode.name,runtimeMinutes:episode.runtimeMinutes,releaseDate:episode.aired};
}
