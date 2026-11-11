"use client";

import { useEffect, useRef, useState } from "react";
import type { TitleDetail } from "@/modules/tvdb/client";
import type { ActionTitle } from "../acquisition-client";
import { EpisodeActions } from "../title-actions";
import { useSeasonSelection } from "./season-selection";
import { RetentionControls } from "../retention-controls";
import { SeasonWatchedToggle } from "../season-actions";
import { readPlaybackHistory, subscribePlaybackHistory } from "../playback-history";
import { preferredSeason } from "./episode-season";
import { EpisodeThumbnail } from "./episode-thumbnail";
import styles from "./title.module.css";

export function SeriesEpisodes({ title, seasons, selectedSeason, selectedEpisode, canManageRetention }: { title: ActionTitle; seasons: TitleDetail["seasons"]; selectedSeason: number | null; selectedEpisode: number | null; canManageRetention: boolean }) {
  const [seasonNumber, setSeasonNumber] = useState(() => preferredSeason(seasons.map((season) => season.seasonNumber), selectedSeason, title.tvdbId));
  const manuallySelected = useRef(false);
  const sorted = [...seasons].sort((a, b) => a.seasonNumber === 0 ? 1 : b.seasonNumber === 0 ? -1 : a.seasonNumber - b.seasonNumber);
  const season = seasons.find((entry) => entry.seasonNumber === seasonNumber);
  const targets = season ? season.episodes.map((episode) => ({ kind: "episode" as const, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, runtimeMinutes: episode.runtimeMinutes, releaseDate: episode.aired })) : [];
  useEffect(() => {
    const update = () => { if (!manuallySelected.current) setSeasonNumber(preferredSeason(seasons.map((entry) => entry.seasonNumber), selectedSeason, title.tvdbId, readPlaybackHistory())); };
    update(); return subscribePlaybackHistory(update);
  }, [seasons, selectedSeason, title.tvdbId]);
  const publishSeason = useSeasonSelection()?.setSeasonNumber;
  useEffect(() => { publishSeason?.(seasonNumber); }, [publishSeason, seasonNumber]);

  return <section className={styles.seasonSection} aria-labelledby="episodes-title">
    <div data-episode-heading className={styles.episodeHeading}><h2 id="episodes-title">Episodes</h2><span>{seasons.length} seasons</span></div>
    {season ? <>
      <div className={styles.seasonPicker}>
        <div><label htmlFor={`season-picker-${title.tvdbId}`}>Season</label><select id={`season-picker-${title.tvdbId}`} value={seasonNumber ?? ""} onChange={(event) => { manuallySelected.current = true; setSeasonNumber(Number(event.target.value)); }}>{sorted.map((entry) => <option key={entry.seasonNumber} value={entry.seasonNumber}>{entry.seasonNumber === 0 ? "Specials" : `Season ${entry.seasonNumber}`}</option>)}</select></div>
        <div className={styles.seasonSummary}><span>{season.episodes.length} episodes</span><SeasonWatchedToggle title={title} onToggle={() => { manuallySelected.current = true; }} episodes={targets} /></div>
      </div>
      <div className={styles.episodeList}>{[...season.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber).map((episode) => <article data-episode-card className={styles.episode} id={`episode-s${episode.seasonNumber}-e${episode.episodeNumber}`} key={episode.tvdbId} aria-label={selectedSeason === episode.seasonNumber && selectedEpisode === episode.episodeNumber ? `Continue with ${episode.name}` : undefined}>
        <EpisodeThumbnail image={episode.imageUrl} name={episode.name} number={episode.episodeNumber} />
        <div data-episode-copy className={styles.episodeCopy}><div data-episode-heading-copy className={styles.episodeSummary}><span>S{episode.seasonNumber} E{episode.episodeNumber}{episode.aired ? ` · ${episode.aired}` : ""}</span><h3><span data-episode-number>{episode.episodeNumber}. </span>{episode.name}</h3></div>{episode.overview ? <p>{episode.overview}</p> : null}</div>
        <EpisodeActions title={title} target={{ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name, runtimeMinutes: episode.runtimeMinutes, releaseDate: episode.aired }} />
      </article>)}</div>
      {canManageRetention ? <details className={styles.titleOptions} key={season.seasonNumber}>
        <summary>Season options</summary>
        <div className={styles.seasonToolbar} aria-label={`Season ${season.seasonNumber} settings`}>
          <RetentionControls title={title} seasonNumber={season.seasonNumber} episodes={season.episodes} />
        </div>
      </details> : null}
    </> : <p className={styles.emptyEpisodes}>TheTVDB has not published an episode guide for this series.</p>}
  </section>;
}
