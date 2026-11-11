"use client";
import { selectSeriesPlayback } from "./series-playback";
import { DownloadButton } from "./downloads/download-button";
import { PlaybackVersionMaintenance } from "./playback-version-maintenance";
import { AirlockControls } from "./airlock-controls";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, setPlaybackWatched, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, prepareWatch, contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { RetentionControls } from "./retention-controls";
import { entryFor, useLibraryEntries } from "./library-status";
import styles from "./title/title.module.css";
import actionStyles from "./title/title-action-bar.module.css";
import { isUpcomingRelease, releaseLabel } from "@/modules/tvdb/release";
import { WatchlistButton } from "./watchlist-button";
import { PlaylistButton } from "./playlists/playlist-button";
import { PlaybackLauncherProvider, usePlaybackLauncher } from "./watch/playback-launcher";
import { TvTitleActionBar, TvEpisodeActionBar, type TvActionFailure } from "./tv/title-controls";
import { TvTitlePreparation, useTvTitlePreparation } from "./tv/title-preparation";

function WatchIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" fill="currentColor" /></svg>; }

export function TitleActions({ title, episodes = [], canManageRetention = false, variant = "standard" }: { title: ActionTitle; episodes?: EpisodeActionTarget[]; canManageRetention?: boolean; variant?: "standard" | "tv" }) {
  if (variant === "tv") return <TitleActionsContent title={title} episodes={episodes} canManageRetention={false} variant={variant} />;
  return <PlaybackLauncherProvider><TitleActionsContent title={title} episodes={episodes} canManageRetention={canManageRetention} variant={variant} /></PlaybackLauncherProvider>;
}

function TitleActionsContent({ title, episodes, canManageRetention, variant }: { title: ActionTitle; episodes: EpisodeActionTarget[]; canManageRetention: boolean; variant: "standard" | "tv" }) {
  const launchPlayback = usePlaybackLauncher();
  const { history, loaded: historyLoaded } = usePlaybackHistory();
  const libraryEntries = useLibraryEntries();
  const [message, setMessage] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const [marking, setMarking] = useState(false);
  const [failure,setFailure] = useState<TvActionFailure>(null);
  const preparation = useTvTitlePreparation(), preparationId = `title:${title.mediaType}:${title.tvdbId}`;
  const blocked = variant === 'tv' && Boolean(preparation?.active && preparation.active !== preparationId);
  const seriesAction = useMemo(() => selectSeriesPlayback(title,episodes,history,episode=>entryFor(libraryEntries,episode.seasonNumber,episode.episodeNumber)?.state==="stored"),[episodes,history,libraryEntries,title]);
  const movieHistory = title.mediaType === "movie" ? history.find((item) => item.key === playbackKey(title)) : undefined;
  const watchLabel = seriesAction?.label || (resumable(movieHistory) ? "Resume movie" : movieHistory?.completed ? "Watch again" : "Start watching");
  const watchTarget = seriesAction?.target || { kind: "title" as const };
  const watchedEpisodes = title.mediaType === "series" ? episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length : 0;
  const unreleasedMovie = title.mediaType === "movie" && isUpcomingRelease(title) && entryFor(libraryEntries, null, null)?.state !== "stored";
  const allEpisodesWatched = title.mediaType === "series" && episodes.length > 0 && watchedEpisodes === episodes.length;

  const preparationKey = JSON.stringify({ title, target: watchTarget });
  const canPrepare = historyLoaded && !unreleasedMovie && (title.mediaType === "movie" || Boolean(seriesAction));
  useEffect(() => {
    if (variant === 'tv' || !canPrepare) return;
    const controller = new AbortController();
    const { title: selectedTitle, target } = JSON.parse(preparationKey) as { title: ActionTitle; target: EpisodeActionTarget | { kind: "title" } };
    // Avoid searches for pages passed through quickly or hidden tabs.
    const timer = setTimeout(() => { if (document.visibilityState === "visible") void prepareWatch(selectedTitle, target, controller.signal); }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [preparationKey, canPrepare, variant]);

  async function watch(resume = true) {
    const token = variant === 'tv' ? preparation?.claim(preparationId,() => {launchPlayback?.cancel();setMessage('Playback preparation cancelled.');setFailure(null);}) : undefined;
    if (token === null) return;
    if (variant === 'tv') {setFailure(null); setMessage('Finding a playable source…');}
    setWatching(true);
    try {
      const context = contextFor(title, watchTarget);
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, watchTarget, update, signal, { resume, directOnly:true }), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setFailure('play');setMessage(error instanceof Error ? error.message : "Playback failed. Try again shortly."); }
    finally { setWatching(false);if (token !== undefined && token !== null) preparation?.release(token); }
  }
  const completed = title.mediaType === "series" ? allEpisodesWatched : Boolean(movieHistory?.completed);
  const watchedLabel = `Mark ${title.mediaType === "series" ? "series" : "movie"} ${completed ? "unwatched" : "watched"}`;
  async function toggleWatched() {
    if (!historyLoaded || marking) return;
    setMarking(true); setMessage(null);setFailure(null);
    try {
      const saved = title.mediaType === "series"
        ? await setPlaybackWatchedMany(episodes.map(episode => contextFor(title, episode)), !completed)
        : await setPlaybackWatched(contextFor(title, { kind: "title" }), !completed);
      if (!saved) {setFailure('watched');setMessage("Could not confirm this change. Reconnect and reload to check its status.");}
    } catch { setFailure('watched');setMessage("Could not update watched status. Please try again."); }
    finally { setMarking(false); }
  }
  if (variant === 'tv') return <TvTitleActionBar title={title} label={watchLabel} loaded={historyLoaded} watching={watching} blocked={blocked} restart={watchLabel.startsWith('Resume')} available={!unreleasedMovie && (title.mediaType !== 'series' || Boolean(seriesAction))} availability={unreleasedMovie ? `Available ${releaseLabel(title.releaseDate) || 'after release'}.` : 'No released episodes are available yet.'} completed={completed} marking={marking} canMark={title.mediaType === 'movie' || episodes.length > 0} watchedLabel={watchedLabel} message={message} failure={failure} onPlay={resume => void watch(resume)} onCancel={() => {launchPlayback?.cancel();setMessage('Playback preparation cancelled.');setFailure(null);}} onWatched={() => void toggleWatched()} />;
  return <div data-tv-title={`${title.mediaType}:${title.tvdbId}`} className={styles.actionArea}>
    <div className={actionStyles.toolbar} data-novi-title-toolbar="" data-novi-media-actions="">
      <div className={actionStyles.primary}>
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <button data-novi-action="play" data-tv-primary-ready={canPrepare} className={styles.watchButton} type="button" onClick={() => void watch(true)} disabled={watching} aria-busy={watching}><WatchIcon /><span className={styles.watchButtonText}><span aria-hidden={watching}>{watchLabel}</span>{watching ? <span>Preparing…</span> : null}</span></button> : null}
      {!unreleasedMovie && watchLabel.startsWith("Resume") ? <button data-novi-action="auxiliary" data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
      {watching && launchPlayback ? <button data-novi-action="auxiliary" data-episode-cancel className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
      </div>
      <div className={actionStyles.icons}>
      <WatchlistButton iconOnly iconStyle="bookmark" className={actionStyles.iconButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, metadata: { releaseDate: title.releaseDate ?? null, overview: title.overview ?? null } }} />
      {(title.mediaType === "movie" || episodes.length > 0) ? <button className={actionStyles.iconButton} data-title-icon="watched" type="button" aria-label={watchedLabel} title={`${watchedLabel}${title.mediaType === "series" ? ` · ${watchedEpisodes} of ${episodes.length} episodes watched` : ""}`} aria-pressed={completed} aria-busy={marking} disabled={!historyLoaded || marking} onClick={() => void toggleWatched()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg></button> : null}
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <DownloadButton iconOnly className={actionStyles.iconButton} title={title} target={watchTarget} /> : null}
      <PlaylistButton iconOnly className={actionStyles.iconButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, overview: title.overview ?? null }} />
      {canManageRetention && !unreleasedMovie ? <AirlockControls compact title={title} target={watchTarget} episodes={episodes} /> : null}
      </div>
    </div>
    {message ? <p className={styles.actionMessage} role="status" aria-live="polite">{message}</p> : null}
    {unreleasedMovie ? <p className={styles.availability}>Coming {releaseLabel(title.releaseDate) || title.year || "soon"}. Watch Now appears if a local file is added.</p> : null}
    <details id="title-management" className={styles.titleOptions}><summary>Title options</summary>{!unreleasedMovie && watchLabel.startsWith("Resume") ? <button className={styles.mobileRestart} type="button" disabled={watching} onClick={() => void watch(false)}>Start over</button> : null}
      {canManageRetention ? <div className={styles.titleSettings}><RetentionControls title={title} /></div> : null}
      <PlaybackVersionMaintenance title={title} episodes={episodes} defaultSeason={watchTarget.kind === "episode" ? watchTarget.seasonNumber : undefined} defaultEpisode={watchTarget.kind === "episode" ? watchTarget.episodeNumber : undefined} />
    </details>
  </div>;
}

export function EpisodeActions({ title, target, variant = "standard" }: { title: ActionTitle; target: EpisodeActionTarget; variant?: "standard" | "tv" }) {
  if (variant === "tv") return <EpisodeActionsContent title={title} target={target} variant={variant} />;
  return <PlaybackLauncherProvider><EpisodeActionsContent title={title} target={target} variant={variant} /></PlaybackLauncherProvider>;
}

export function ShuffleSeason({ title, episodes }: { title: ActionTitle; episodes: EpisodeActionTarget[] }) {
  return <PlaybackLauncherProvider><ShuffleSeasonButton title={title} episodes={episodes} /></PlaybackLauncherProvider>;
}

function ShuffleSeasonButton({ title, episodes }: { title: ActionTitle; episodes: EpisodeActionTarget[] }) {
  const launchPlayback = usePlaybackLauncher();
  const entries = useLibraryEntries();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const playable = episodes.filter(episode => !episodeIsUpcoming(title, episode) ||
    entryFor(entries, episode.seasonNumber, episode.episodeNumber)?.state === "stored");

  async function shuffle() {
    if (busy || !playable.length || !launchPlayback) return;
    const episode = playable[Math.floor(Math.random() * playable.length)];
    const context = contextFor(title, episode);
    setBusy(true);
    setMessage(null);
    try {
      await launchPlayback.launch(context, async (update, signal) =>
        playbackHref(await acquireWatch(title, episode, update, signal, { resume: true, directOnly: true }), context, { resume: true }), setMessage);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not play an episode.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className={actionStyles.icons}><button className={actionStyles.iconButton} type="button" aria-label="Shuffle season" title="Shuffle season" aria-busy={busy} disabled={busy || !playable.length} onClick={() => void shuffle()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c1.3 0 2.4-.8 3.4-2m5.2-8c1-1.2 2.1-2 3.4-2h3m-4-4 4 4-4 4" /></svg>
    </button></div>
    {message ? <p className={styles.episodeMessage} role="status">{message}</p> : null}
  </>;
}

function EpisodeActionsContent({ title, target, variant }: { title: ActionTitle; target: EpisodeActionTarget; variant: "standard" | "tv" }) {
  const launchPlayback = usePlaybackLauncher();
  const { history, loaded } = usePlaybackHistory();
  const libraryEntry = entryFor(useLibraryEntries(), target.seasonNumber, target.episodeNumber);
  const [watching, setWatching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failure,setFailure] = useState<TvActionFailure>(null), [marking,setMarking] = useState(false);
  const preparation = useTvTitlePreparation(), preparationId = `episode:${target.seasonNumber}:${target.episodeNumber}`;
  const blocked = variant === 'tv' && Boolean(preparation?.active && preparation.active !== preparationId);
  const context = contextFor(title, target);
  const item = history.find((candidate) => candidate.key === playbackKey(context));
  const label = resumable(item) ? "Resume" : item?.completed ? "Replay" : "Play";
  const unreleased = episodeIsUpcoming(title, target) && libraryEntry?.state !== "stored";
  async function watch(resume = true) {
    const token = variant === 'tv' ? preparation?.claim(preparationId,() => {launchPlayback?.cancel();setMessage('Playback preparation cancelled.');setFailure(null);}) : undefined;
    if (token === null) return;
    if (variant === 'tv') {setFailure(null);setMessage('Finding a playable source…');}
    setWatching(true);
    try {
      const acquire = async (update: (message: string) => void, signal?: AbortSignal) => playbackHref(await acquireWatch(title, target, update, signal, { resume, directOnly:true }), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setFailure('play');setMessage(error instanceof Error ? error.message : "Episode playback failed."); }
    finally { setWatching(false);if (token !== undefined && token !== null) preparation?.release(token); }
  }
  async function markWatched() {
    if (!loaded || marking) return;
    setMarking(true);setFailure(null);setMessage(null);
    try { if (!await setPlaybackWatched(context,!item?.completed)) {setFailure('watched');setMessage('Could not confirm watched status.');} }
    catch {setFailure('watched');setMessage('Could not save watched status.');}
    finally {setMarking(false);}
  }
  if (variant === 'tv') return <TvEpisodeActionBar episodeKey={`${target.seasonNumber}:${target.episodeNumber}`} label={label} loaded={loaded} watching={watching} blocked={blocked} restart={resumable(item)} available={!unreleased} availability={`Available ${releaseLabel(target.releaseDate) || 'after release'}`} completed={Boolean(item?.completed)} marking={marking} progress={resumable(item) && item?.durationSeconds ? Math.min(99,Math.max(0,Math.round(item.positionSeconds / item.durationSeconds * 100))) : null} message={message} failure={failure} onPlay={resume => void watch(resume)} onCancel={() => {launchPlayback?.cancel();setMessage('Playback preparation cancelled.');setFailure(null);}} onWatched={() => void markWatched()} />;
  return <div data-episode-actions className={styles.episodeActions}>
    {!unreleased ? <button data-episode-play className={styles.episodeWatch} type="button" onClick={() => void watch(true)} disabled={watching}><WatchIcon /> {watching ? "Preparing…" : label}</button> : <small>Available {releaseLabel(target.releaseDate) || "after release"}</small>}{!unreleased && resumable(item) ? <button data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    {watching && launchPlayback ? <button data-episode-cancel className={styles.startOver} type="button" onClick={() => { launchPlayback.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}
    {!unreleased ? <DownloadButton title={title} target={target} /> : null}
    <button className={styles.episodeWatchedButton} type="button" aria-label={item?.completed ? "Mark episode unwatched" : "Mark episode watched"} title={item?.completed ? "Mark unwatched" : "Mark watched"} aria-pressed={Boolean(item?.completed)} onClick={() => setPlaybackWatched(context, !item?.completed)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg><span data-episode-watched-label>{item?.completed ? "Mark unwatched" : "Mark watched"}</span></button>
    <small className={styles.episodeMessage} aria-live="polite">{message}</small>
  </div>;
}

function episodeIsUpcoming(title: ActionTitle, episode: EpisodeActionTarget) { return isUpcomingRelease(episode) || (!episode.releaseDate && isUpcomingRelease(title)); }
const PlaybackHistoryContext = createContext<ReturnType<typeof useOwnedPlaybackHistory> | null>(null);
/** One history synchronization and one player for the entire TV title screen. */
export function TitlePlaybackProvider({ children }: { children: ReactNode }) {
  const value = useOwnedPlaybackHistory();
  const closed = useCallback(() => window.dispatchEvent(new Event('novi:tv-title-playback-closed')),[]);
  return <PlaybackHistoryContext.Provider value={value}><TvTitlePreparation><PlaybackLauncherProvider onClosed={closed}>{children}</PlaybackLauncherProvider></TvTitlePreparation></PlaybackHistoryContext.Provider>;
}
function usePlaybackHistory() {
  const shared = useContext(PlaybackHistoryContext);
  const own = useOwnedPlaybackHistory(shared === null);
  return shared || own;
}
function useOwnedPlaybackHistory(enabled = true) {
  const [history, setHistory] = useState<PlaybackHistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const refresh = () => setHistory(readPlaybackHistory());
    refresh();
    void syncPlaybackHistory().then(value => { if (active) setHistory(value); }).catch(() => undefined).finally(() => { if (active) setLoaded(true); });
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { active = false; unsubscribe(); };
  }, [enabled]);
  return { history, loaded };
}
