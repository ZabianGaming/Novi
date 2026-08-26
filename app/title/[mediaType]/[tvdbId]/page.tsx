/* eslint-disable @next/next/no-html-link-for-pages */
import { notFound } from "next/navigation";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { EpisodeActions, TitleActions } from "../../../title-actions";
import { RetentionControls } from "../../../retention-controls";
import { SeasonWatchedToggle } from "../../../season-actions";
import { LibraryStatusProvider } from "../../../library-status";
import { NoviWordmark } from "../../../novi-mark";
import type { EpisodeActionTarget } from "../../../acquisition-client";
import styles from "../../title.module.css";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ mediaType: string; tvdbId: string }>; searchParams?: Promise<{ season?: string; episode?: string }> }

export default async function TitlePage({ params, searchParams }: Props) {
  const raw = await params;
  if ((raw.mediaType !== "series" && raw.mediaType !== "movie") || !/^\d+$/.test(raw.tvdbId)) notFound();
  const mediaType = raw.mediaType as "series" | "movie";
  const tvdbId = Number(raw.tvdbId);
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1) notFound();

  let title;
  try { title = await new TvdbClient().getTitle(mediaType, tvdbId); }
  catch (error) { if (error instanceof TvdbError && error.status === 404) notFound(); throw error; }
  const canManageRetention = isAdmin(await getNoviUser());
  const continuation = await searchParams;
  const selectedSeason = continuation?.season && /^\d+$/.test(continuation.season) ? Number(continuation.season) : null;
  const selectedEpisode = continuation?.episode && /^\d+$/.test(continuation.episode) ? Number(continuation.episode) : null;

  const actionTitle = { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, releaseDate: title.releaseDate, imdbId: title.imdbId, imageUrl: title.imageUrl, overview: title.overview, isAnime: title.genres.some((genre) => genre.toLowerCase() === "anime") };
  const episodeTargets: EpisodeActionTarget[] = title.seasons.flatMap((season) => season.episodes.map((episode) => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, releaseDate: episode.aired })));
  return (
    <main className={styles.detailPage}>
      <LibraryStatusProvider tvdbId={title.tvdbId} mediaType={title.mediaType}>
      <header className={styles.header}><a className={styles.brand} href="/"><NoviWordmark id="novi-title" /></a><nav><a href={`/?tab=${title.mediaType}#watchlist`}>My List</a><a href="/settings">Settings</a><a className={styles.back} href={`/?tab=${title.mediaType}`}>‹ Back to browse</a></nav></header>
      <section className={styles.detailHero} style={{ "--detail-image": `url("${title.imageUrl || ""}")` } as React.CSSProperties}>
        <div className={styles.detailShade} />
        <div className={styles.detailContent}>
          <div className={styles.detailPoster}>{title.imageUrl ? <img src={title.imageUrl} alt={`${title.name} poster`} /> : <span>{title.name.slice(0, 1)}</span>}</div>
          <div className={styles.detailCopy}>
            <p className={styles.kicker}>{title.mediaType === "series" ? "TV series" : "Movie"} · TVDB {title.tvdbId}</p>
            <h1>{title.name}</h1>
            <div className={styles.metadata}><span>{title.year || "Year unknown"}</span>{title.status ? <span>{title.status}</span> : null}{title.runtime ? <span>{title.runtime} min</span> : null}</div>
            {title.genres.length ? <div className={styles.genres}>{title.genres.map((genre) => <span key={genre}>{genre}</span>)}</div> : null}
            <p className={styles.overview}>{title.overview || "No overview is currently available from TheTVDB."}</p>
            <TitleActions title={actionTitle} episodes={episodeTargets} canManageRetention={canManageRetention} />
          </div>
        </div>
      </section>

      {title.mediaType === "series" ? (
        <section className={styles.seasonSection} aria-labelledby="episodes-title">
          <div className={styles.sectionHeading}><div><p className={styles.kicker}>Episode guide</p><h2 id="episodes-title">Seasons & episodes</h2></div><span>{title.seasons.length} seasons</span></div>
          {title.seasons.length ? title.seasons.map((season) => (
            <details className={styles.season} key={season.seasonNumber} open={selectedSeason !== null ? season.seasonNumber === selectedSeason : season.seasonNumber === title.seasons.find((item) => item.seasonNumber > 0)?.seasonNumber}>
              <summary><div><strong>{season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`}</strong><span>{season.episodes.length} episodes</span></div></summary>
              <div className={styles.seasonToolbar} aria-label={`${season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`} settings`}>
                <SeasonWatchedToggle title={actionTitle} episodes={season.episodes.map((episode) => ({ kind: "episode" as const, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name }))} />
                {canManageRetention ? <RetentionControls title={actionTitle} seasonNumber={season.seasonNumber} episodes={season.episodes} /> : null}
              </div>
              <div className={styles.episodeList}>{season.episodes.map((episode) => (
                <article className={styles.episode} id={`episode-s${episode.seasonNumber}-e${episode.episodeNumber}`} key={episode.tvdbId} aria-label={selectedSeason === episode.seasonNumber && selectedEpisode === episode.episodeNumber ? `Continue with ${episode.name}` : undefined}>
                  <div className={styles.episodeImage}>{episode.imageUrl ? <img src={episode.imageUrl} alt="" loading="lazy" /> : <span>{String(episode.episodeNumber).padStart(2, "0")}</span>}</div>
                  <div className={styles.episodeCopy}><span>S{String(episode.seasonNumber).padStart(2, "0")} E{String(episode.episodeNumber).padStart(2, "0")}{episode.absoluteNumber !== null ? ` · Absolute ${episode.absoluteNumber}` : ""}{episode.aired ? ` · ${episode.aired}` : ""}</span><h3>{episode.name}</h3>{episode.overview ? <p>{episode.overview}</p> : null}</div>
                  <EpisodeActions title={actionTitle} target={{ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, releaseDate: episode.aired }} />
                </article>
              ))}</div>
            </details>
          )) : <p className={styles.emptyEpisodes}>TheTVDB has not published an episode guide for this series.</p>}
        </section>
      ) : null}
      </LibraryStatusProvider>
      <footer className={styles.footer}>Metadata provided by TheTVDB · Playback availability checked privately through TorBox</footer>
    </main>
  );
}
