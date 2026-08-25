"use client";

import { useEffect, useMemo, useState } from "react";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, setPlaybackWatched, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { RetentionControls } from "./retention-controls";
import { AvailabilityLine, entryFor, storedEpisodeCount, useLibraryEntries } from "./library-status";
import styles from "./title/title.module.css";

export function TitleActions({ title, episodes = [] }: { title: ActionTitle; episodes?: EpisodeActionTarget[] }) {
  const history = usePlaybackHistory();
  const libraryEntries = useLibraryEntries();
  const [message, setMessage] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const seriesAction = useMemo(() => {
    if (title.mediaType !== "series" || !episodes.length) return null;
    const ordered = [...episodes].sort(episodeOrder);
    const progress = history.filter((item) => item.mediaType === "series" && item.tvdbId === title.tvdbId && resumable(item)).sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt))[0];
    if (progress) return { target: historyTarget(progress), href: progress.playbackHref, label: `Resume S${progress.seasonNumber} E${progress.episodeNumber}` };
    const next = ordered.find((episode) => !history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed) ?? ordered[0];
    const hasWatched = history.some((item) => item.mediaType === "series" && item.tvdbId === title.tvdbId && item.completed);
    return { target: next, href: null, label: `${hasWatched ? "Watch next" : "Start series"} · S${next.seasonNumber} E${next.episodeNumber}` };
  }, [episodes, history, title]);
  const movieHistory = title.mediaType === "movie" ? history.find((item) => item.key === playbackKey(title)) : undefined;
  const watchLabel = seriesAction?.label || (resumable(movieHistory) ? "Resume movie" : movieHistory?.completed ? "Watch again" : "Watch now");
  const watchTarget = seriesAction?.target || { kind: "title" as const };
  const watchedEpisodes = title.mediaType === "series" ? episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length : 0;

  async function watch(resume = true) {
    setWatching(true);
    try { const href = await acquireWatch(title, watchTarget, setMessage); window.location.assign(playbackHref(href, contextFor(title, watchTarget), { resume })); }
    catch (error) { setMessage(`${error instanceof Error ? error.message : "Playback failed."} Check Indexers in Settings.`); }
    finally { setWatching(false); }
  }
  return <div className={styles.actionArea}><div className={styles.actions}>
    <button className={styles.watchButton} type="button" onClick={() => void watch(true)} disabled={watching || (title.mediaType === "series" && !seriesAction)}><span aria-hidden="true">▶</span> {watching ? "Preparing…" : watchLabel}</button>{watchLabel.startsWith("Resume") ? <button className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    </div><RetentionControls title={title} /><div className={styles.titleHistory}>{title.mediaType === "movie" ? <AvailabilityLine entry={entryFor(libraryEntries, null, null)} /> : <span className={styles.availability}>{storedEpisodeCount(libraryEntries)} of {episodes.length} episodes on server</span>}<span>{title.mediaType === "series" ? `${watchedEpisodes} of ${episodes.length} episodes watched` : movieHistory?.completed ? "✓ Watched" : resumable(movieHistory) ? `${progressPercent(movieHistory!)}% watched` : "Unwatched"}</span>{title.mediaType === "movie" ? <button type="button" onClick={() => setPlaybackWatched(contextFor(title, { kind: "title" }), !movieHistory?.completed)}>{movieHistory?.completed ? "Mark unwatched" : "Mark watched"}</button> : null}{title.mediaType === "series" && episodes.length ? <button type="button" onClick={() => setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), watchedEpisodes < episodes.length)}>{watchedEpisodes < episodes.length ? "Mark series watched" : "Mark series unwatched"}</button> : null}</div><p className={styles.availability}>{title.mediaType === "series" ? "Novi resumes an unfinished episode or selects the first unwatched episode." : "Novi resumes unfinished playback and syncs completion across signed-in devices."}</p><p className={styles.actionMessage} aria-live="polite">{message}</p></div>;
}

export function EpisodeActions({ title, target }: { title: ActionTitle; target: EpisodeActionTarget }) {
  const history = usePlaybackHistory();
  const libraryEntry = entryFor(useLibraryEntries(), target.seasonNumber, target.episodeNumber);
  const [watching, setWatching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const context = contextFor(title, target);
  const item = history.find((candidate) => candidate.key === playbackKey(context));
  const label = resumable(item) ? "Resume" : item?.completed ? "Replay" : "Watch now";
  async function watch(resume = true) {
    setWatching(true);
    try { const href = await acquireWatch(title, target, setMessage); window.location.assign(playbackHref(href, context, { resume })); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Episode playback failed."); }
    finally { setWatching(false); }
  }
  return <div className={styles.episodeActions}>
    <span className={item?.completed ? styles.watchedState : styles.unwatchedState}>{item?.completed ? "✓ Watched" : resumable(item) ? `${progressPercent(item!)}% watched` : "Unwatched"}</span>
    <AvailabilityLine entry={libraryEntry} />
    <button className={styles.episodeWatch} type="button" onClick={() => void watch(true)} disabled={watching}>▶ {watching ? "Preparing…" : label}</button>{resumable(item) ? <button className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    <button className={styles.watchedToggle} type="button" onClick={() => setPlaybackWatched(context, !item?.completed)}>{item?.completed ? "Mark unwatched" : "Mark watched"}</button>
    <small className={styles.episodeMessage} aria-live="polite">{message}</small>
  </div>;
}

function historyTarget(item: PlaybackHistoryItem): EpisodeActionTarget { return { kind: "episode", seasonNumber: item.seasonNumber!, episodeNumber: item.episodeNumber!, episodeTvdbId: item.episodeTvdbId ?? 0, episodeName: item.episodeName || `Episode ${item.episodeNumber}` }; }
function episodeOrder(left: EpisodeActionTarget, right: EpisodeActionTarget) { const leftSeason = left.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : left.seasonNumber; const rightSeason = right.seasonNumber === 0 ? Number.MAX_SAFE_INTEGER : right.seasonNumber; return leftSeason - rightSeason || left.episodeNumber - right.episodeNumber; }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
function usePlaybackHistory() { const [history, setHistory] = useState<PlaybackHistoryItem[]>([]); useEffect(() => { const refresh = () => setHistory(readPlaybackHistory()); refresh(); void syncPlaybackHistory().then(setHistory); return subscribePlaybackHistory(refresh); }, []); return history; }
