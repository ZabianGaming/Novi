/* eslint-disable @next/next/no-img-element -- Direct provider artwork in the webOS-compatible TV client. */
import { notFound, redirect } from "next/navigation";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { TitleActions, EpisodeActions, TitlePlaybackProvider } from "../../../../title-actions";
import { LibraryStatusProvider } from "../../../../library-status";
import { preferredSeason } from "../../../../title/episode-season";
import type { ActionTitle, EpisodeActionTarget } from "../../../../acquisition-client";
import { TvShell } from "../../../interface-shell";
import { boundedPage, tvTitleHref } from "../../../interface-model";
import styles from "../../../interface.module.css";

export const dynamic = "force-dynamic";
export default async function TvTitle({ params, searchParams }: { params: Promise<{ mediaType: string; tvdbId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await params;
  if ((raw.mediaType !== "movie" && raw.mediaType !== "series") || !/^\d{1,12}$/.test(raw.tvdbId) || !Number.isSafeInteger(Number(raw.tvdbId)) || Number(raw.tvdbId) < 1) notFound();
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Ftv");
  const client = new TvdbClient(); let title;
  try { title = await client.getTitle(raw.mediaType, Number(raw.tvdbId)); } catch (error) { if (error instanceof TvdbError && error.status === 404) notFound(); throw error; }
  const parameters = await searchParams;
  const history = await listPlaybackProgress(user.id).catch(() => []);
  const requestedSeason = typeof parameters.season === "string" && /^\d{1,5}$/.test(parameters.season) ? Number(parameters.season) : null;
  const seasonNumber = preferredSeason(title.seasons.map(season => season.seasonNumber), requestedSeason, title.tvdbId, history);
  const season = title.seasons.find(season => season.seasonNumber === seasonNumber), page = boundedPage(parameters.page, 1000);
  const episodes = [...(season?.episodes || [])].sort((a, b) => a.episodeNumber - b.episodeNumber);
  const requestedEpisode = typeof parameters.episode === "string" && /^\d{1,5}$/.test(parameters.episode) ? Number(parameters.episode) : null;
  const selectedIndex = episodes.findIndex(episode => episode.episodeNumber === requestedEpisode);
  const offset = parameters.page === undefined && selectedIndex >= 0 ? Math.floor(selectedIndex / 18) * 18 : Math.min(page, Math.max(0, Math.ceil(episodes.length / 18) - 1)) * 18;
  const actionTitle: ActionTitle = { runtimeMinutes: title.runtime, seasonEpisodeCounts: Object.fromEntries(title.seasons.map(season => [season.seasonNumber, season.episodes.length])), tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, releaseDate: title.releaseDate, imdbId: title.imdbId, imageUrl: title.imageUrl, overview: title.overview, isAnime: title.genres.some(genre => genre.toLowerCase() === "anime") };
  const target = (episode: typeof episodes[number]): EpisodeActionTarget => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, runtimeMinutes: episode.runtimeMinutes, releaseDate: episode.aired });
  const allTargets = title.seasons.flatMap(season => season.episodes.map(target));
  return <TvShell active={title.mediaType}><LibraryStatusProvider tvdbId={title.tvdbId} mediaType={title.mediaType}><TitlePlaybackProvider>
    <a className={styles.button} href={`/tv?view=${title.mediaType}`}>Back to {title.mediaType === "movie" ? "Movies" : "Shows"}</a>
    <section className={styles.detail} aria-label="Title details">{title.imageUrl ? <img className={styles.detailPoster} src={title.imageUrl} alt="" /> : null}<div className={styles.detailCopy}><h1>{title.name}</h1><p className={styles.metadata}>{[title.year, title.mediaType === "movie" ? "Movie" : "Series", title.runtime ? `${title.runtime} min` : null, ...title.genres.slice(0, 3)].filter(Boolean).join(" · ")}</p><p className={styles.overview}>{title.overview || "No overview is available."}</p><div className={styles.controls}><TitleActions title={actionTitle} episodes={allTargets} variant="tv" /></div></div></section>
    {title.mediaType === "series" ? <section className={styles.episodes}><h2>Episodes</h2><nav className={styles.seasonNav} aria-label="Seasons">{[...title.seasons].sort((a, b) => (a.seasonNumber || Infinity) - (b.seasonNumber || Infinity)).map(entry => <a key={entry.seasonNumber} className={styles.button} aria-current={entry.seasonNumber === seasonNumber ? "page" : undefined} href={`${tvTitleHref(title)}?season=${entry.seasonNumber}#episodes`}>{entry.seasonNumber === 0 ? "Specials" : `Season ${entry.seasonNumber}`}</a>)}</nav><div id="episodes">{episodes.slice(offset, offset + 18).map(episode => <article key={episode.tvdbId} id={`tv-episode-${episode.episodeNumber}`} className={styles.episode} aria-label={episode.episodeNumber === requestedEpisode ? `Continue with ${episode.name}` : undefined}>{episode.imageUrl ? <img src={episode.imageUrl} alt="" loading="lazy" /> : null}<div className={styles.episodeCopy}><small>S{episode.seasonNumber} E{episode.episodeNumber}{episode.aired ? ` · ${episode.aired}` : ""}</small><h3>{episode.name}</h3><p>{episode.overview ? `${episode.overview.slice(0, 180)}${episode.overview.length > 180 ? "…" : ""}` : ""}</p></div><EpisodeActions title={actionTitle} target={target(episode)} variant="tv" /></article>)}</div>{!episodes.length ? <p>No episodes are available for this season.</p> : null}<div className={styles.buttons}>{offset > 0 ? <a className={styles.button} href={`${tvTitleHref(title)}?season=${seasonNumber}&page=${Math.max(0, offset / 18 - 1)}#episodes`}>Previous episodes</a> : null}{offset + 18 < episodes.length ? <a className={styles.button} href={`${tvTitleHref(title)}?season=${seasonNumber}&page=${offset / 18 + 1}#episodes`}>Next episodes</a> : null}</div></section> : null}
  </TitlePlaybackProvider></LibraryStatusProvider></TvShell>;
}
