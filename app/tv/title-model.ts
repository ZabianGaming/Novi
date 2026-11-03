import type { EpisodeDetail, TitleDetail } from "@/modules/tvdb/client";
import type { ActionTitle, EpisodeActionTarget } from "../acquisition-client";
export function tvEpisodeTarget(episode: EpisodeDetail): EpisodeActionTarget {
  return {kind:'episode',seasonNumber:episode.seasonNumber,episodeNumber:episode.episodeNumber,absoluteNumber:episode.absoluteNumber,episodeTvdbId:episode.tvdbId,episodeName:episode.name,runtimeMinutes:episode.runtimeMinutes,releaseDate:episode.aired};
}

export function tvActionTitle(title:TitleDetail):ActionTitle{return {runtimeMinutes:title.runtime,seasonEpisodeCounts:Object.fromEntries(title.seasons.map(season=>[season.seasonNumber,season.episodes.length])),tvdbId:title.tvdbId,mediaType:title.mediaType,name:title.name,year:title.year,releaseDate:title.releaseDate,imdbId:title.imdbId,imageUrl:title.imageUrl,overview:title.overview,isAnime:title.genres.some(genre=>genre.toLowerCase()==="anime")};}
