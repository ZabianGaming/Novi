"use client";
import { DownloadButton } from "./downloads/download-button";
import { PlaybackVersionMaintenance } from "./playback-version-maintenance";
import { AirlockControls } from "./airlock-controls";

import { useEffect, useMemo, useState } from "react";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, setPlaybackWatched, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, prepareWatch, contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { RetentionControls } from "./retention-controls";
import { entryFor, useLibraryEntries } from "./library-status";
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
  const { history, loaded: historyLoaded } = usePlaybackHistory();
  const libraryEntries = useLibraryEntries();
  const [message, setMessage] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const [optionsOpened, setOptionsOpened] = useState(false);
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
  const watchLabel = seriesAction?.label || (resumable(movieHistory) ? "Resume movie" : movieHistory?.completed ? "Watch again" : "Start watching");
  const watchTarget = seriesAction?.target || { kind: "title" as const };
  const watchedEpisodes = title.mediaType === "series" ? episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length : 0;
  const unreleasedMovie = title.mediaType === "movie" && isUpcomingRelease(title) && entryFor(libraryEntries, null, null)?.state !== "stored";
  const allEpisodesWatched = title.mediaType === "series" && episodes.length > 0 && watchedEpisodes === episodes.length;

  const preparationKey = JSON.stringify({ title, target: watchTarget });
  const canPrepare = historyLoaded && !unreleasedMovie && (title.mediaType === "movie" || Boolean(seriesAction));
  useEffect(() => {
    if (!canPrepare) return;
    const controller = new AbortController();
    const { title: selectedTitle, target } = JSON.parse(preparationKey) as { title: ActionTitle; target: EpisodeActionTarget | { kind: "title" } };
    // Avoid searches for pages passed through quickly or hidden tabs.
    const timer = setTimeout(() => { if (document.visibilityState === "visible") void prepareWatch(selectedTitle, target, controller.signal); }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [preparationKey, canPrepare]);

  async function watch(resume = true) {
    setWatching(true);
    try {
      const context = contextFor(title, watchTarget);
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, watchTarget, update, signal, { resume, directOnly:true }), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setMessage(error instanceof Error ? error.message : "Playback failed. Try again shortly."); }
    finally { setWatching(false); }
  }
  return <div data-tv-title={`${title.mediaType}:${title.tvdbId}`} className={styles.actionArea}>
    <div className={styles.actions} data-novi-media-actions="">
      <div className={styles.primaryActions}>
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <button data-novi-action="play" data-tv-primary-ready={canPrepare} className={styles.watchButton} type="button" onClick={() => void watch(true)} disabled={watching} aria-busy={watching}><WatchIcon /><span className={styles.watchButtonText}><span aria-hidden={watching}>{watchLabel}</span>{watching ? <span>Preparing…</span> : null}</span></button> : null}
      {!unreleasedMovie && watchLabel.startsWith("Resume") ? <button data-novi-action="auxiliary" data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
      {watching && launchPlayback ? <button data-novi-action="auxiliary" data-episode-cancel className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
      </div>
      <div className={styles.secondaryActions} data-novi-secondary-actions="">
      <WatchlistButton className={styles.watchlistButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, metadata: { releaseDate: title.releaseDate ?? null, overview: title.overview ?? null } }} />
      <PlaylistButton className={styles.watchlistButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, overview: title.overview ?? null }} />
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <DownloadButton title={title} target={watchTarget} /> : null}
      </div>
    </div>
    {message ? <p className={styles.actionMessage} role="status" aria-live="polite">{message}</p> : null}
    {unreleasedMovie ? <p className={styles.availability}>Coming {releaseLabel(title.releaseDate) || title.year || "soon"}. Watch Now appears if a local file is added.</p> : null}
    <details id="title-management" className={styles.titleOptions} onToggle={event => { if (event.currentTarget.open) setOptionsOpened(true); }}><summary>Title options</summary>{!unreleasedMovie && watchLabel.startsWith("Resume") ? <button className={styles.mobileRestart} type="button" disabled={watching} onClick={() => void watch(false)}>Start over</button> : null}<div className={styles.titleSettings}>
      {canManageRetention ? <RetentionControls title={title} /> : null}
      {canManageRetention && !unreleasedMovie && optionsOpened ? <AirlockControls title={title} target={watchTarget} episodes={episodes} /> : null}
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
      <PlaybackVersionMaintenance title={title} episodes={episodes} defaultSeason={watchTarget.kind === "episode" ? watchTarget.seasonNumber : undefined} defaultEpisode={watchTarget.kind === "episode" ? watchTarget.episodeNumber : undefined} />
    </details>
  </div>;
}

export function EpisodeActions({ title, target }: { title: ActionTitle; target: EpisodeActionTarget }) {
  return <PlaybackLauncherProvider><EpisodeActionsContent title={title} target={target} /></PlaybackLauncherProvider>;
}

function EpisodeActionsContent({ title, target }: { title: ActionTitle; target: EpisodeActionTarget }) {
  const launchPlayback = usePlaybackLauncher();
  const { history } = usePlaybackHistory();
  const libraryEntry = entryFor(useLibraryEntries(), target.seasonNumber, target.episodeNumber);
  const [watching, setWatching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const context = contextFor(title, target);
  const item = history.find((candidate) => candidate.key === playbackKey(context));
  const label = resumable(item) ? "Resume" : item?.completed ? "Replay" : "Play";
  const unreleased = episodeIsUpcoming(title, target) && libraryEntry?.state !== "stored";
  async function watch(resume = true) {
    setWatching(true);
    try {
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, target, update, signal, { resume, directOnly:true }), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setMessage(error instanceof Error ? error.message : "Episode playback failed."); }
    finally { setWatching(false); }
  }
  return <div data-episode-actions className={styles.episodeActions}>
    {!unreleased ? <button data-episode-play className={styles.episodeWatch} type="button" onClick={() => void watch(true)} disabled={watching}><WatchIcon /> {watching ? "Preparing…" : label}</button> : <small>Available {releaseLabel(target.releaseDate) || "after release"}</small>}{!unreleased && resumable(item) ? <button data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    {watching && launchPlayback ? <button data-episode-cancel className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
    {!unreleased ? <DownloadButton title={title} target={target} /> : null}
    <button className={styles.episodeWatchedButton} type="button" aria-label={item?.completed ? "Mark episode unwatched" : "Mark episode watched"} title={item?.completed ? "Mark unwatched" : "Mark watched"} aria-pressed={Boolean(item?.completed)} onClick={() => setPlaybackWatched(context, !item?.completed)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg><span data-episode-watched-label>{item?.completed ? "Mark unwatched" : "Mark watched"}</span></button>
    <small className={styles.episodeMessage} aria-live="polite">{message}</small>
  </div>;
}

function historyTarget(item: PlaybackHistoryItem): EpisodeActionTarget { return { kind: "episode", seasonNumber: item.seasonNumber!, episodeNumber: item.episodeNumber!, episodeTvdbId: item.episodeTvdbId ?? 0, episodeName: item.episodeName || `Episode ${item.episodeNumber}` }; }
function episodeOrder(left: EpisodeActionTarget, right: EpisodeActionTarget) { const leftSeason = left.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : left.seasonNumber; const rightSeason = right.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : right.seasonNumber; return leftSeason - rightSeason || left.episodeNumber - right.episodeNumber; }
function episodeIsUpcoming(title: ActionTitle, episode: EpisodeActionTarget) { return isUpcomingRelease(episode) || (!episode.releaseDate && isUpcomingRelease(title)); }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
function usePlaybackHistory() {
  const [history, setHistory] = useState<PlaybackHistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => setHistory(readPlaybackHistory());
    refresh();
    void syncPlaybackHistory().then(value => { if (active) setHistory(value); }).catch(() => undefined).finally(() => { if (active) setLoaded(true); });
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { active = false; unsubscribe(); };
  }, []);
  return { history, loaded };
}
