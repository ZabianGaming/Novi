import { notFound } from "next/navigation";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { TitleActions } from "../../../title-actions";
import { SeriesEpisodes } from "../../series-episodes";
import { LibraryStatusProvider } from "../../../library-status";
import { CatalogHeader } from "../../../catalog-header";
import { DEFAULT_ACCOUNT } from "@/modules/accounts/model";
import { MovieRelated } from "../../movie-related";
import { TitleOverview } from "../../title-overview";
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
  const user = await getNoviUser();
  const canManageRetention = isAdmin(user);
  const continuation = await searchParams;
  const selectedSeason = continuation?.season && /^\d+$/.test(continuation.season) ? Number(continuation.season) : null;
  const selectedEpisode = continuation?.episode && /^\d+$/.test(continuation.episode) ? Number(continuation.episode) : null;

  const actionTitle = { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, releaseDate: title.releaseDate, imdbId: title.imdbId, imageUrl: title.imageUrl, overview: title.overview, isAnime: title.genres.some((genre) => genre.toLowerCase() === "anime") };
  const episodeTargets: EpisodeActionTarget[] = title.seasons.flatMap((season) => season.episodes.map((episode) => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, releaseDate: episode.aired })));
  return (
    <main className={styles.detailPage}>
      <LibraryStatusProvider tvdbId={title.tvdbId} mediaType={title.mediaType}>
      <CatalogHeader section={mediaType} account={user ? { id: user.id, displayName: user.displayName, role: user.role, createdAt: "" } : DEFAULT_ACCOUNT} />
      <section className={styles.detailHero} style={{ "--detail-image": `url("${title.imageUrl || ""}")` } as React.CSSProperties}>
        <div className={styles.detailShade} />
        <div className={styles.detailContent}>
          <div className={styles.detailPoster}>{title.imageUrl ? <img src={title.imageUrl} alt={`${title.name} poster`} /> : <span>{title.name.slice(0, 1)}</span>}</div>
          <div className={styles.detailCopy}>
            <h1>{title.name}</h1>
            <div className={styles.metadata}><span>{title.year || "Year unknown"}</span><span>{title.mediaType === "series" ? "TV series" : "Movie"}</span>{title.status ? <span>{title.status}</span> : null}{title.runtime ? <span>{title.runtime} min</span> : null}</div>
            {title.genres.length ? <div className={styles.genres}>{title.genres.map((genre) => <span key={genre}>{genre}</span>)}</div> : null}
            <TitleOverview key={`${title.mediaType}:${title.tvdbId}`} text={title.overview || "No overview is currently available from TheTVDB."} />
            <TitleActions title={actionTitle} episodes={episodeTargets} canManageRetention={canManageRetention} />
          </div>
        </div>
      </section>

      {title.mediaType === "series" ? <SeriesEpisodes key={title.tvdbId} title={actionTitle} seasons={title.seasons} selectedSeason={selectedSeason} selectedEpisode={selectedEpisode} canManageRetention={canManageRetention} /> : null}
      {title.mediaType === "movie" ? <MovieRelated key={title.tvdbId} tvdbId={title.tvdbId} /> : null}
      </LibraryStatusProvider>
      <footer className={styles.footer}>Metadata provided by TheTVDB · Playback availability checked privately through TorBox</footer>
    </main>
  );
}
