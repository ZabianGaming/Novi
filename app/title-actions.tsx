"use client";
import { DownloadButton } from "./downloads/download-button";

import { useEffect, useMemo, useState } from "react";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, setPlaybackWatched, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { RetentionControls } from "./retention-controls";
import { AvailabilityLine, entryFor, storedEpisodeCount, useLibraryEntries } from "./library-status";
import styles from "./title/title.module.css";
import { isUpcomingRelease, releaseLabel } from "@/modules/tvdb/release";
import { WatchlistButton } from "./watchlist-button";
import { PlaylistButton } from "./playlists/playlist-button";
import { PlaybackLauncherProvider, usePlaybackLauncher } from "./watch/playback-launcher";

function WatchIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" fill="currentColor" /></svg>; }

export function TitleActions({ title, episodes = [], canManageRetention = false }: { title: ActionTitle; episodes?: EpisodeActionTarget[]; canManageRetention?: boolean }) {
  return <PlaybackLauncherProvider><TitleActionsContent title={title} episodes={episodes} canManageRetention={canManageRetention} /></PlaybackLauncherProvider>;
}

function TitleActionsContent({ title, episodes, canManageRetention }: { title: ActionTitle; episodes: EpisodeActionTarget[]; canManageRetention: boolean }) {
  const launchPlayback = usePlaybackLauncher();
  const history = usePlaybackHistory();
  const libraryEntries = useLibraryEntries();
  const [message, setMessage] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const seriesAction = useMemo(() => {
    if (title.mediaType !== "series" || !episodes.length) return null;
    const ordered = [...episodes].sort(episodeOrder).filter((episode) => !episodeIsUpcoming(title, episode) || entryFor(libraryEntries, episode.seasonNumber, episode.episodeNumber)?.state === "stored");
    if (!ordered.length) return null;
    const eligible = new Set(ordered.map((episode) => playbackKey(contextFor(title, episode))));
    const progress = history.filter((item) => item.mediaType === "series" && item.tvdbId === title.tvdbId && resumable(item) && eligible.has(item.key)).sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt))[0];
    if (progress) return { target: ordered.find((episode) => playbackKey(contextFor(title, episode)) === progress.key) ?? historyTarget(progress), href: progress.playbackHref, label: `Resume S${progress.seasonNumber} E${progress.episodeNumber}` };
    const next = ordered.find((episode) => !history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed) ?? ordered[0];
    const hasWatched = history.some((item) => item.mediaType === "series" && item.tvdbId === title.tvdbId && item.completed);
    return { target: next, href: null, label: `${hasWatched ? "Watch next" : "Start series"} · S${next.seasonNumber} E${next.episodeNumber}` };
  }, [episodes, history, libraryEntries, title]);
  const movieHistory = title.mediaType === "movie" ? history.find((item) => item.key === playbackKey(title)) : undefined;
  const watchLabel = seriesAction?.label || (resumable(movieHistory) ? "Resume movie" : movieHistory?.completed ? "Watch again" : "Watch now");
  const watchTarget = seriesAction?.target || { kind: "title" as const };
  const watchedEpisodes = title.mediaType === "series" ? episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length : 0;
  const unreleasedMovie = title.mediaType === "movie" && isUpcomingRelease(title) && entryFor(libraryEntries, null, null)?.state !== "stored";
  const allEpisodesWatched = title.mediaType === "series" && episodes.length > 0 && watchedEpisodes === episodes.length;

  async function watch(resume = true) {
    setWatching(true);
    try {
      const context = contextFor(title, watchTarget);
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, watchTarget, update, signal), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setMessage(`${error instanceof Error ? error.message : "Playback failed."} Check Indexers in Settings.`); }
    finally { setWatching(false); }
  }
  return <div className={styles.actionArea}>
    <div className={styles.actions}>
      <div className={styles.primaryActions}>
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <button className={styles.watchButton} type="button" onClick={() => void watch(true)} disabled={watching}><WatchIcon /> {watching ? "Preparing…" : watchLabel}</button> : null}
      {!unreleasedMovie && watchLabel.startsWith("Resume") ? <button data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
      {watching && launchPlayback ? <button className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
      </div>
      <div className={styles.secondaryActions}>
      <WatchlistButton className={styles.watchlistButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, metadata: { releaseDate: title.releaseDate ?? null, overview: title.overview ?? null } }} />
      <PlaylistButton className={styles.watchlistButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, overview: title.overview ?? null }} />
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <DownloadButton title={title} target={watchTarget} /> : null}
      </div>
    </div>
    {message ? <p className={styles.actionMessage} role="status" aria-live="polite">{message}</p> : null}
    {unreleasedMovie ? <p className={styles.availability}>Coming {releaseLabel(title.releaseDate) || title.year || "soon"}. Watch Now appears if a local file is added.</p> : null}
    <div data-title-status className={styles.titleStatus}>
      {title.mediaType === "movie" ? <AvailabilityLine entry={entryFor(libraryEntries, null, null)} /> : <span>{storedEpisodeCount(libraryEntries)} of {episodes.length} episodes on server</span>}
      <span>{title.mediaType === "series" ? `${watchedEpisodes} of ${episodes.length} episodes watched` : movieHistory?.completed ? "Watched" : resumable(movieHistory) ? `${progressPercent(movieHistory!)}% watched` : "Unwatched"}</span>
    </div>
    <details id="title-management" className={styles.titleOptions}><summary>Title options</summary>{!unreleasedMovie && watchLabel.startsWith("Resume") ? <button className={styles.mobileRestart} type="button" disabled={watching} onClick={() => void watch(false)}>Start over</button> : null}<div className={styles.titleSettings}>
      {canManageRetention ? <RetentionControls title={title} /> : null}
      {title.mediaType === "movie" ? <button className={`${styles.watchedControl} ${movieHistory?.completed ? styles.watchedControlActive : ""}`} type="button" aria-pressed={Boolean(movieHistory?.completed)} onClick={() => setPlaybackWatched(contextFor(title, { kind: "title" }), !movieHistory?.completed)}>
        <span className={styles.settingIcon} aria-hidden="true">✓</span>
        <span className={styles.settingCopy}><strong>{movieHistory?.completed ? "Movie watched" : "Mark movie as watched"}</strong><small>{movieHistory?.completed ? "This title is complete in your history." : resumable(movieHistory) ? `Currently ${progressPercent(movieHistory!)}% complete.` : "Update your personal watch history."}</small></span>
        <span className={styles.settingAction}>{movieHistory?.completed ? "Undo" : "Mark"}</span>
      </button> : null}
      {title.mediaType === "series" && episodes.length ? <button className={`${styles.watchedControl} ${allEpisodesWatched ? styles.watchedControlActive : ""}`} type="button" aria-pressed={allEpisodesWatched} onClick={() => setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), !allEpisodesWatched)}>
        <span className={styles.settingIcon} aria-hidden="true">✓</span>
        <span className={styles.settingCopy}><strong>{allEpisodesWatched ? "Series watched" : "Mark series as watched"}</strong><small>{watchedEpisodes} of {episodes.length} episodes watched</small></span>
        <span className={styles.settingAction}>{allEpisodesWatched ? "Undo" : "Mark all"}</span>
      </button> : null}
    </div>
    <p className={styles.availability}>{title.mediaType === "series" ? "Novi resumes an unfinished episode or selects the first released, unwatched episode." : "Novi resumes unfinished playback and syncs completion across signed-in devices."}</p>
    </details>
  </div>;
}

export function EpisodeActions({ title, target }: { title: ActionTitle; target: EpisodeActionTarget }) {
  return <PlaybackLauncherProvider><EpisodeActionsContent title={title} target={target} /></PlaybackLauncherProvider>;
}

function EpisodeActionsContent({ title, target }: { title: ActionTitle; target: EpisodeActionTarget }) {
  const launchPlayback = usePlaybackLauncher();
  const history = usePlaybackHistory();
  const libraryEntry = entryFor(useLibraryEntries(), target.seasonNumber, target.episodeNumber);
  const [watching, setWatching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const context = contextFor(title, target);
  const item = history.find((candidate) => candidate.key === playbackKey(context));
  const label = resumable(item) ? "Resume" : item?.completed ? "Replay" : "Watch now";
  const unreleased = episodeIsUpcoming(title, target) && libraryEntry?.state !== "stored";
  async function watch(resume = true) {
    setWatching(true);
    try {
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, target, update, signal), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setMessage(error instanceof Error ? error.message : "Episode playback failed."); }
    finally { setWatching(false); }
  }
  return <div data-episode-actions className={styles.episodeActions}>
    <span className={item?.completed ? styles.watchedState : styles.unwatchedState}>{item?.completed ? "✓ Watched" : resumable(item) ? `${progressPercent(item!)}% watched` : "Unwatched"}</span>
    <AvailabilityLine entry={libraryEntry} />
    {!unreleased ? <button data-episode-play className={styles.episodeWatch} type="button" onClick={() => void watch(true)} disabled={watching}><WatchIcon /> {watching ? "Preparing…" : label}</button> : <small>Available {releaseLabel(target.releaseDate) || "after release"}</small>}{!unreleased && resumable(item) ? <button data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    {watching && launchPlayback ? <button className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
    {!unreleased ? <DownloadButton title={title} target={target} /> : null}
    <button className={styles.episodeWatchedButton} type="button" onClick={() => setPlaybackWatched(context, !item?.completed)}>{item?.completed ? "Mark unwatched" : "Mark watched"}</button>
    <small className={styles.episodeMessage} aria-live="polite">{message}</small>
  </div>;
}

function historyTarget(item: PlaybackHistoryItem): EpisodeActionTarget { return { kind: "episode", seasonNumber: item.seasonNumber!, episodeNumber: item.episodeNumber!, episodeTvdbId: item.episodeTvdbId ?? 0, episodeName: item.episodeName || `Episode ${item.episodeNumber}` }; }
function episodeOrder(left: EpisodeActionTarget, right: EpisodeActionTarget) { const leftSeason = left.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : left.seasonNumber; const rightSeason = right.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : right.seasonNumber; return leftSeason - rightSeason || left.episodeNumber - right.episodeNumber; }
function episodeIsUpcoming(title: ActionTitle, episode: EpisodeActionTarget) { return isUpcomingRelease(episode) || (!episode.releaseDate && isUpcomingRelease(title)); }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
function usePlaybackHistory() { const [history, setHistory] = useState<PlaybackHistoryItem[]>([]); useEffect(() => { const refresh = () => setHistory(readPlaybackHistory()); refresh(); void syncPlaybackHistory().then(setHistory); return subscribePlaybackHistory(refresh); }, []); return history; }
