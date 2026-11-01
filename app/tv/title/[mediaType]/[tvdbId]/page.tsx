import { notFound, redirect } from "next/navigation";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { preferredSeason } from "../../../../title/episode-season";
import type { ActionTitle } from "../../../../acquisition-client";
import { tvEpisodeTarget } from "../../../title-model";
import { TvShell } from "../../../interface-shell";
import { boundedPage } from "../../../interface-model";

import { TvTitleScreen } from '../../../title-screen';

export const dynamic = "force-dynamic";
export default async function TvTitle({ params, searchParams }: { params: Promise<{ mediaType: string; tvdbId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await params;
  if ((raw.mediaType !== "movie" && raw.mediaType !== "series") || !/^\d{1,12}$/.test(raw.tvdbId) || !Number.isSafeInteger(Number(raw.tvdbId)) || Number(raw.tvdbId) < 1) notFound();
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Ftv");
  const client = new TvdbClient(); let title;
  try { title = await client.getTitle(raw.mediaType, Number(raw.tvdbId)); } catch (error) { if (error instanceof TvdbError && error.status === 404) notFound(); throw error; }
  const parameters = await searchParams;
  const [progressResult,artResult] = await Promise.allSettled([listPlaybackProgress(user.id),client.getBackdrop(title.mediaType,title.tvdbId)]);
  const history = progressResult.status === 'fulfilled' ? progressResult.value : [], progressUnavailable = progressResult.status === 'rejected';
  const backdrop = artResult.status === 'fulfilled' ? artResult.value : null;
  const requestedSeason = typeof parameters.season === "string" && /^\d{1,5}$/.test(parameters.season) ? Number(parameters.season) : null;
  const seasonNumber = preferredSeason(title.seasons.map(season => season.seasonNumber), requestedSeason, title.tvdbId, history);
  const season = title.seasons.find(season => season.seasonNumber === seasonNumber), page = boundedPage(parameters.page, 1000);
  const episodes = [...(season?.episodes || [])].sort((a, b) => a.episodeNumber - b.episodeNumber);
  const requestedEpisode = typeof parameters.episode === "string" && /^\d{1,5}$/.test(parameters.episode) ? Number(parameters.episode) : null;
  const selectedIndex = episodes.findIndex(episode => episode.episodeNumber === requestedEpisode);
  const offset = parameters.page === undefined && selectedIndex >= 0 ? Math.floor(selectedIndex / 18) * 18 : Math.min(page, Math.max(0, Math.ceil(episodes.length / 18) - 1)) * 18;
  const actionTitle: ActionTitle = { runtimeMinutes: title.runtime, seasonEpisodeCounts: Object.fromEntries(title.seasons.map(season => [season.seasonNumber, season.episodes.length])), tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, releaseDate: title.releaseDate, imdbId: title.imdbId, imageUrl: title.imageUrl, overview: title.overview, isAnime: title.genres.some(genre => genre.toLowerCase() === "anime") };
  const allTargets = title.seasons.flatMap(season => season.episodes.map(tvEpisodeTarget));
  return <TvShell active={title.mediaType}><TvTitleScreen owner={user.id} title={title} actionTitle={actionTitle} allTargets={allTargets} episodes={episodes} seasonNumber={seasonNumber} requestedEpisode={requestedEpisode} offset={offset} backdrop={backdrop} progressUnavailable={progressUnavailable} /></TvShell>;
}
