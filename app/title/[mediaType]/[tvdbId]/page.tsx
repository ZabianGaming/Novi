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
import mobile from "../../mobile-details.module.css";
import { MobileTitleBar } from "../../mobile-title-bar";
import { TitlePanels } from "../../title-panels";
import { SeasonSelectionProvider } from "../../season-selection";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ mediaType: string; tvdbId: string }>; searchParams?: Promise<{ season?: string; episode?: string }> }

export default async function TitlePage({ params, searchParams }: Props) {
  const raw = await params;
  if ((raw.mediaType !== "series" && raw.mediaType !== "movie") || !/^\d+$/.test(raw.tvdbId)) notFound();
  const mediaType = raw.mediaType as "series" | "movie";
  const tvdbId = Number(raw.tvdbId);
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1) notFound();

  const client = new TvdbClient();
  // Start the independent lookups together; the title decides 404 first.
  const userLookup = getNoviUser();
  const backdropLookup = client.getBackdrop(mediaType, tvdbId).catch(() => null);
  userLookup.catch(() => undefined);
  let title;
  try { title = await client.getTitle(mediaType, tvdbId); }
  catch (error) { if (error instanceof TvdbError && error.status === 404) notFound(); throw error; }
  const [user, backdrop] = await Promise.all([userLookup, backdropLookup]);
  const canManageRetention = isAdmin(user);
  const continuation = await searchParams;
  const selectedSeason = continuation?.season && /^\d+$/.test(continuation.season) ? Number(continuation.season) : null;
  const selectedEpisode = continuation?.episode && /^\d+$/.test(continuation.episode) ? Number(continuation.episode) : null;

  const actionTitle = { runtimeMinutes: title.runtime, seasonEpisodeCounts: Object.fromEntries(title.seasons.map(season => [season.seasonNumber, season.episodes.length])), tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, releaseDate: title.releaseDate, imdbId: title.imdbId, imageUrl: title.imageUrl, overview: title.overview, isAnime: title.genres.some((genre) => genre.toLowerCase() === "anime") };
  const episodeTargets: EpisodeActionTarget[] = title.seasons.flatMap((season) => season.episodes.map((episode) => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, runtimeMinutes: episode.runtimeMinutes, releaseDate: episode.aired })));
  return (
    <main key={`${mediaType}:${tvdbId}`} className={`${styles.detailPage} ${mobile.page}`}>
      <LibraryStatusProvider tvdbId={title.tvdbId} mediaType={title.mediaType}><SeasonSelectionProvider>
      <CatalogHeader section={mediaType} account={user ? { id: user.id, displayName: user.displayName, role: user.role, createdAt: "" } : DEFAULT_ACCOUNT} />
      <section className={`${styles.detailHero} ${mobile.hero}`} style={{ "--detail-image": backdrop ? `url("${backdrop.imageUrl}")` : "none" } as React.CSSProperties}>
        <MobileTitleBar mediaType={mediaType} />
        <div className={styles.detailShade} />
        <div className={styles.detailContent}>
          <div className={styles.detailPoster}>{title.imageUrl ? <img src={title.imageUrl} alt={`${title.name} poster`} /> : <span>{title.name.slice(0, 1)}</span>}</div>
          <div className={styles.detailCopy}>
            <h1>{title.name}</h1>
            <div className={`${styles.metadata} ${mobile.metadata}`}><span>{title.year || "Year unknown"}</span><span>{title.mediaType === "series" ? "TV series" : "Movie"}</span>{title.status ? <span>{title.status}</span> : null}{title.runtime ? <span>{title.runtime} min</span> : null}</div>
            {title.genres.length ? <div className={`${styles.genres} ${mobile.genres}`}>{title.genres.map((genre) => <span key={genre}>{genre}</span>)}</div> : null}
            <div className={mobile.overview}><TitleOverview key={`${title.mediaType}:${title.tvdbId}`} text={title.overview || "No overview is currently available from TheTVDB."} /></div>
            <TitleActions title={actionTitle} episodes={episodeTargets} canManageRetention={canManageRetention} />
          </div>
        </div>
      </section>

      <TitlePanels episodes={title.mediaType === "series" ? <SeriesEpisodes key={title.tvdbId} title={actionTitle} seasons={title.seasons} selectedSeason={selectedSeason} selectedEpisode={selectedEpisode} canManageRetention={canManageRetention} /> : undefined}
        about={<><h2>About {title.name}</h2><p>{title.overview || "No overview is currently available from TheTVDB."}</p><p>{title.year} · {title.mediaType === "series" ? "TV series" : "Movie"}{title.runtime ? ` · ${title.runtime} min` : ""}</p>{title.genres.length ? <p>{title.genres.join(" · ")}</p> : null}</>}
        related={title.mediaType === "movie" ? <MovieRelated key={title.tvdbId} tvdbId={title.tvdbId} /> : undefined} />
      </SeasonSelectionProvider></LibraryStatusProvider>
      <footer className={styles.footer}>Metadata provided by TheTVDB · Playback availability checked privately through TorBox</footer>
    </main>
  );
}
