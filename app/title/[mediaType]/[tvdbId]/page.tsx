/* eslint-disable @next/next/no-html-link-for-pages */
import { notFound } from "next/navigation";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { getTorBoxConfiguration } from "@/modules/torbox/config";
import { TorBoxClient } from "@/modules/torbox/client";
import { EpisodeActions, RequestButton, TitleActions } from "../../../title-actions";
import type { EpisodeActionTarget } from "../../../acquisition-client";
import styles from "../../title.module.css";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ mediaType: string; tvdbId: string }> }

export default async function TitlePage({ params }: Props) {
  const raw = await params;
  if ((raw.mediaType !== "series" && raw.mediaType !== "movie") || !/^\d+$/.test(raw.tvdbId)) notFound();
  const mediaType = raw.mediaType as "series" | "movie";
  const tvdbId = Number(raw.tvdbId);
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1) notFound();

  let title;
  try { title = await new TvdbClient().getTitle(mediaType, tvdbId); }
  catch (error) { if (error instanceof TvdbError && error.status === 404) notFound(); throw error; }

  let watchHref: string | null = null;
  if (mediaType === "movie" && getTorBoxConfiguration().configured) {
    try {
      const downloads = await new TorBoxClient().listDownloads();
      const titleWords = normalize(title.name);
      const match = titleWords.length > 1 ? downloads.filter((download) => download.ready && normalize(download.name).includes(titleWords)).flatMap((download) => download.files.filter((file) => file.streamable).map((file) => ({ download, file }))).sort((left, right) => (right.file.size ?? 0) - (left.file.size ?? 0))[0] : undefined;
      if (match) watchHref = `/watch/${match.download.id}/${match.file.id}`;
    } catch {
      watchHref = null;
    }
  }

  const actionTitle = { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, imdbId: title.imdbId, imageUrl: title.imageUrl };
  const episodeTargets: EpisodeActionTarget[] = title.seasons.flatMap((season) => season.episodes.map((episode) => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name })));
  return (
    <main className={styles.detailPage}>
      <header className={styles.header}><a className={styles.brand} href="/">NOVI</a><nav><a href="/settings">Settings</a><a className={styles.back} href="/">‹ Back to browse</a></nav></header>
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
            <TitleActions title={actionTitle} watchHref={watchHref} episodes={episodeTargets} />
          </div>
        </div>
      </section>

      {title.mediaType === "series" ? (
        <section className={styles.seasonSection} aria-labelledby="episodes-title">
          <div className={styles.sectionHeading}><div><p className={styles.kicker}>Episode guide</p><h2 id="episodes-title">Seasons & episodes</h2></div><span>{title.seasons.length} seasons</span></div>
          {title.seasons.length ? title.seasons.map((season) => (
            <details className={styles.season} key={season.seasonNumber} open={season.seasonNumber === title.seasons.find((item) => item.seasonNumber > 0)?.seasonNumber}>
              <summary><div><strong>{season.seasonNumber === 0 ? "Specials" : `Season ${season.seasonNumber}`}</strong><span>{season.episodes.length} episodes</span></div><RequestButton title={actionTitle} target={{ kind: "season", seasonNumber: season.seasonNumber }} label="Request season" /></summary>
              <div className={styles.episodeList}>{season.episodes.map((episode) => (
                <article className={styles.episode} key={episode.tvdbId}>
                  <div className={styles.episodeImage}>{episode.imageUrl ? <img src={episode.imageUrl} alt="" loading="lazy" /> : <span>{String(episode.episodeNumber).padStart(2, "0")}</span>}</div>
                  <div className={styles.episodeCopy}><span>S{String(episode.seasonNumber).padStart(2, "0")} E{String(episode.episodeNumber).padStart(2, "0")}{episode.aired ? ` · ${episode.aired}` : ""}</span><h3>{episode.name}</h3>{episode.overview ? <p>{episode.overview}</p> : null}</div>
                  <EpisodeActions title={actionTitle} target={{ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name }} />
                </article>
              ))}</div>
            </details>
          )) : <p className={styles.emptyEpisodes}>TheTVDB has not published an episode guide for this series.</p>}
        </section>
      ) : null}
      <footer className={styles.footer}>Metadata provided by TheTVDB · Playback availability checked privately through TorBox</footer>
    </main>
  );
}

function normalize(value: string) { return value.toLowerCase().replace(/\b(19|20)\d{2}\b/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
