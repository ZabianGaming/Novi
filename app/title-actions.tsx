"use client";
import { SavedVersionPicker } from "./saved-version-picker";
import { selectSeriesPlayback } from "./series-playback";
import { DownloadButton } from "./downloads/download-button";
import { AirlockControls } from "./airlock-controls";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSeasonSelection } from "./title/season-selection";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, setPlaybackWatched, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackContext, type PlaybackHistoryItem } from "./playback-history";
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
import { useContinueRemoval } from "./title/continue-removal";

function RestartIcon() { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2 7M4 4v7h7" /></svg>; }
function WatchIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" fill="currentColor" /></svg>; }

export function TitleActions({ title, episodes = [], canManageRetention = false, variant = "standard" }: { title: ActionTitle; episodes?: EpisodeActionTarget[]; canManageRetention?: boolean; variant?: "standard" | "tv" }) {
  if (variant === "tv") return <TitleActionsContent title={title} episodes={episodes} canManageRetention={false} variant={variant} />;
  return <PlaybackLauncherProvider><TitleActionsContent title={title} episodes={episodes} canManageRetention={canManageRetention} variant={variant} /></PlaybackLauncherProvider>;
}

function TitleActionsContent({ title, episodes, canManageRetention, variant }: { title: ActionTitle; episodes: EpisodeActionTarget[]; canManageRetention: boolean; variant: "standard" | "tv" }) {
  const { history, loaded: historyLoaded } = usePlaybackHistory();
  const libraryEntries = useLibraryEntries();
  const [message, setMessage] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [failure,setFailure] = useState<TvActionFailure>(null);
  const seriesAction = useMemo(() => selectSeriesPlayback(title,episodes,history,episode=>entryFor(libraryEntries,episode.seasonNumber,episode.episodeNumber)?.state==="stored"),[episodes,history,libraryEntries,title]);
  const movieHistory = title.mediaType === "movie" ? history.find((item) => item.key === playbackKey(title)) : undefined;
  const watchLabel = seriesAction?.label || (resumable(movieHistory) ? "Resume movie" : movieHistory?.completed ? "Watch again" : "Start watching");
  const watchTarget = seriesAction?.target || { kind: "title" as const };
  const { watch, cancel, watching, blocked, launchPlayback } = useWatchAction({ title, target: watchTarget, context: contextFor(title, watchTarget), variant, preparationId: `title:${title.mediaType}:${title.tvdbId}`, setMessage, setFailure, failureMessage: "Playback failed. Try again shortly." });
  const watchedEpisodes = title.mediaType === "series" ? episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length : 0;
  const unreleasedMovie = title.mediaType === "movie" && isUpcomingRelease(title) && entryFor(libraryEntries, null, null)?.state !== "stored";
  const allEpisodesWatched = title.mediaType === "series" && episodes.length > 0 && watchedEpisodes === episodes.length;
  const continueRemoval = useContinueRemoval(title, history, historyLoaded && variant !== "tv");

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
  if (variant === 'tv') return <TvTitleActionBar title={title} label={watchLabel} loaded={historyLoaded} watching={watching} blocked={blocked} restart={watchLabel.startsWith('Resume')} available={!unreleasedMovie && (title.mediaType !== 'series' || Boolean(seriesAction))} availability={unreleasedMovie ? `Available ${releaseLabel(title.releaseDate) || 'after release'}.` : 'No released episodes are available yet.'} completed={completed} marking={marking} canMark={title.mediaType === 'movie' || episodes.length > 0} watchedLabel={watchedLabel} message={message} failure={failure} onPlay={resume => void watch(resume)} onCancel={cancel} onWatched={() => void toggleWatched()} />;
  return <div data-tv-title={`${title.mediaType}:${title.tvdbId}`} className={styles.actionArea}>
    <div className={actionStyles.toolbar} data-novi-title-toolbar="" data-novi-media-actions="">
      <div className={actionStyles.primary}>
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <button data-novi-action="play" data-tv-primary-ready={canPrepare} className={styles.watchButton} type="button" onClick={() => void watch(true)} disabled={watching} aria-busy={watching}><WatchIcon /><span className={styles.watchButtonText}><span aria-hidden={watching}>{watchLabel}</span>{watching ? <span>Preparing…</span> : null}</span></button> : null}
      {!unreleasedMovie && watchLabel.startsWith("Resume") ? <button data-novi-action="auxiliary" data-restart className={`${styles.startOver} ${styles.titleStartOver}`} type="button" onClick={() => void watch(false)} disabled={watching}><RestartIcon />Start over</button> : null}
      {watching && launchPlayback ? <button data-novi-action="auxiliary" data-episode-cancel className={styles.startOver} type="button" onClick={cancel}>Cancel</button> : null}
      </div>
      <div className={actionStyles.icons}>
      {!unreleasedMovie && (title.mediaType === "movie" || seriesAction) ? <SavedVersionPicker title={title} target={watchTarget} className={actionStyles.iconButton} disabled={watching} onMessage={setMessage} /> : null}
      <WatchlistButton iconOnly iconStyle="bookmark" className={actionStyles.iconButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, metadata: { releaseDate: title.releaseDate ?? null, overview: title.overview ?? null } }} />
      {(title.mediaType === "movie" || episodes.length > 0) ? <button className={actionStyles.iconButton} data-title-icon="watched" type="button" aria-label={watchedLabel} title={`${watchedLabel}${title.mediaType === "series" ? ` · ${watchedEpisodes} of ${episodes.length} episodes watched` : ""}`} aria-pressed={completed} aria-busy={marking} disabled={!historyLoaded || marking} onClick={() => void toggleWatched()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg></button> : null}
      {!unreleasedMovie && (title.mediaType !== "series" || seriesAction) ? <DownloadButton iconOnly className={actionStyles.iconButton} title={title} target={watchTarget} /> : null}
      <PlaylistButton iconOnly className={actionStyles.iconButton} item={{ mediaType: title.mediaType, mediaId: String(title.tvdbId), title: title.name, imageUrl: title.imageUrl ?? null, year: title.year, overview: title.overview ?? null }} />
      {canManageRetention && !unreleasedMovie ? <AirlockControls compact title={title} target={watchTarget} episodes={episodes} /> : null}
      {(title.mediaType === "series" && episodes.length > 0) || continueRemoval.listed ? <TitleMoreOptions title={title} episodes={episodes} fallbackSeason={watchTarget.kind === "episode" ? watchTarget.seasonNumber : null} onMessage={setMessage} continueRemoval={continueRemoval} /> : null}
      </div>
    </div>
    {message ? <p className={styles.actionMessage} role="status" aria-live="polite">{message}</p> : null}
    {unreleasedMovie ? <p className={styles.availability}>Coming {releaseLabel(title.releaseDate) || title.year || "soon"}. Watch Now appears if a local file is added.</p> : null}
    {canManageRetention ? <div className={styles.titleSettings}><RetentionControls title={title} /></div> : null}
  </div>;
}

export function EpisodeActions({ title, target, variant = "standard" }: { title: ActionTitle; target: EpisodeActionTarget; variant?: "standard" | "tv" }) {
  if (variant === "tv") return <EpisodeActionsContent title={title} target={target} variant={variant} />;
  return <PlaybackLauncherProvider><EpisodeActionsContent title={title} target={target} variant={variant} /></PlaybackLauncherProvider>;
}

function ShuffleIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c1.3 0 2.4-.8 3.4-2m5.2-8c1-1.2 2.1-2 3.4-2h3m-4-4 4 4-4 4" /></svg>; }

function RemoveIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></svg>; }

/** Overflow menu beside the title icons; a home for less frequent actions. */
function TitleMoreOptions({ title, episodes, fallbackSeason, onMessage, continueRemoval }: { title: ActionTitle; episodes: EpisodeActionTarget[]; fallbackSeason: number | null; onMessage: (message: string | null) => void; continueRemoval: ReturnType<typeof useContinueRemoval> }) {
  const launchPlayback = usePlaybackLauncher();
  const entries = useLibraryEntries();
  const selected = useSeasonSelection()?.seasonNumber ?? null;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const playable = (episode: EpisodeActionTarget) => !episodeIsUpcoming(title, episode) || entryFor(entries, episode.seasonNumber, episode.episodeNumber)?.state === "stored";
  const seasons = [...new Set(episodes.map(episode => episode.seasonNumber))];
  const season = selected !== null && seasons.includes(selected) ? selected : fallbackSeason !== null && seasons.includes(fallbackSeason) ? fallbackSeason : seasons.filter(number => number > 0).sort((a, b) => a - b)[0] ?? seasons[0] ?? null;
  const seasonEpisodes = episodes.filter(episode => episode.seasonNumber === season && playable(episode));
  // Specials are excluded from a whole-series shuffle; they remain available by choosing that season.
  const seriesEpisodes = episodes.filter(episode => episode.seasonNumber > 0 && playable(episode));
  const seasonLabel = season === 0 ? "specials" : `season ${season}`;

  const close = useCallback((focus = false) => { setOpen(false); if (focus) trigger.current?.focus(); }, []);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close(); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(true); } };
    window.addEventListener("pointerdown", outside); window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape); };
  }, [open, close]);

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") { close(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[index]?.focus();
  }
  async function shuffle(pool: EpisodeActionTarget[]) {
    if (busy || !pool.length || !launchPlayback) return;
    close(true);
    const episode = pool[Math.floor(Math.random() * pool.length)];
    const context = contextFor(title, episode);
    setBusy(true); onMessage(null);
    try {
      await launchPlayback.launch(context, async (update, signal, onDeviceRegistered) =>
        playbackHref(await acquireWatch(title, episode, update, signal, { resume: true, directOnly: true, onDeviceRegistered }), context, { resume: true }), onMessage);
    } catch (error) { onMessage(error instanceof Error ? error.message : "Could not play an episode."); }
    finally { setBusy(false); }
  }

  return <div className={actionStyles.moreHost}>
    <button ref={trigger} className={actionStyles.iconButton} data-title-icon="more" type="button" aria-label="More options" title="More options" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-busy={busy}
      onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); setOpen(true); } }}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>
    </button>
    {open ? <div ref={menu} id={id} role="menu" tabIndex={-1} aria-label={`More options for ${title.name}`} className={actionStyles.moreMenu} onKeyDown={keys}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && !trigger.current?.contains(event.relatedTarget as Node)) close(); }}>
      {season !== null ? <button role="menuitem" type="button" className={actionStyles.moreItem} data-title-menu="shuffle-season" disabled={busy || !seasonEpisodes.length} onClick={() => void shuffle(seasonEpisodes)}><ShuffleIcon /><span>Shuffle {seasonLabel}</span></button> : null}
      {seasons.filter(number => number > 0).length > 1 ? <button role="menuitem" type="button" className={actionStyles.moreItem} data-title-menu="shuffle-series" disabled={busy || !seriesEpisodes.length} onClick={() => void shuffle(seriesEpisodes)}><ShuffleIcon /><span>Shuffle all seasons</span></button> : null}
      {continueRemoval.listed ? <button role="menuitem" type="button" className={actionStyles.moreItem} data-title-menu="remove-continue" disabled={continueRemoval.removing} onClick={() => { close(true); onMessage(null); void continueRemoval.remove().then(onMessage); }}><RemoveIcon /><span>Remove from Continue Watching</span></button> : null}
    </div> : null}
  </div>;
}

function EpisodeActionsContent({ title, target, variant }: { title: ActionTitle; target: EpisodeActionTarget; variant: "standard" | "tv" }) {
  const { history, loaded } = usePlaybackHistory();
  const libraryEntry = entryFor(useLibraryEntries(), target.seasonNumber, target.episodeNumber);
  const [message, setMessage] = useState<string | null>(null);
  const [failure,setFailure] = useState<TvActionFailure>(null), [marking,setMarking] = useState(false);
  const context = contextFor(title, target);
  const { watch, cancel, watching, blocked, launchPlayback } = useWatchAction({ title, target, context, variant, preparationId: `episode:${target.seasonNumber}:${target.episodeNumber}`, setMessage, setFailure, failureMessage: "Episode playback failed." });
  const item = history.find((candidate) => candidate.key === playbackKey(context));
  const label = resumable(item) ? "Resume" : item?.completed ? "Replay" : "Play";
  const unreleased = episodeIsUpcoming(title, target) && libraryEntry?.state !== "stored";
  async function markWatched() {
    if (!loaded || marking) return;
    setMarking(true);setFailure(null);setMessage(null);
    try { if (!await setPlaybackWatched(context,!item?.completed)) {setFailure('watched');setMessage('Could not confirm watched status.');} }
    catch {setFailure('watched');setMessage('Could not save watched status.');}
    finally {setMarking(false);}
  }
  if (variant === 'tv') return <TvEpisodeActionBar episodeKey={`${target.seasonNumber}:${target.episodeNumber}`} label={label} loaded={loaded} watching={watching} blocked={blocked} restart={resumable(item)} available={!unreleased} availability={`Available ${releaseLabel(target.releaseDate) || 'after release'}`} completed={Boolean(item?.completed)} marking={marking} progress={resumable(item) && item?.durationSeconds ? Math.min(99,Math.max(0,Math.round(item.positionSeconds / item.durationSeconds * 100))) : null} message={message} failure={failure} onPlay={resume => void watch(resume)} onCancel={cancel} onWatched={() => void markWatched()} />;
  return <div data-episode-actions className={styles.episodeActions}>
    {!unreleased ? <button data-episode-play className={styles.episodeWatch} type="button" onClick={() => void watch(true)} disabled={watching}><WatchIcon /> {watching ? "Preparing…" : label}</button> : <small>Available {releaseLabel(target.releaseDate) || "after release"}</small>}{!unreleased && resumable(item) ? <button data-restart className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
    {watching && launchPlayback ? <button data-episode-cancel className={styles.startOver} type="button" onClick={cancel}>Cancel</button> : null}
    {!unreleased ? <DownloadButton title={title} target={target} /> : null}
    <button className={styles.episodeWatchedButton} type="button" aria-label={item?.completed ? "Mark episode unwatched" : "Mark episode watched"} title={item?.completed ? "Mark unwatched" : "Mark watched"} aria-pressed={Boolean(item?.completed)} onClick={() => setPlaybackWatched(context, !item?.completed)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg><span data-episode-watched-label>{item?.completed ? "Mark unwatched" : "Mark watched"}</span></button>
    <small className={styles.episodeMessage} aria-live="polite">{message}</small>
  </div>;
}

/** Watch Now for one title or episode, including the TV single-preparation lock. */
function useWatchAction({ title, target, context, variant, preparationId, setMessage, setFailure, failureMessage }: {
  title: ActionTitle; target: EpisodeActionTarget | { kind: "title" }; context: PlaybackContext; variant: "standard" | "tv"; preparationId: string;
  setMessage: (message: string | null) => void; setFailure: (failure: TvActionFailure) => void; failureMessage: string;
}) {
  const launchPlayback = usePlaybackLauncher();
  const preparation = useTvTitlePreparation();
  const [watching, setWatching] = useState(false);
  const blocked = variant === 'tv' && Boolean(preparation?.active && preparation.active !== preparationId);
  const cancel = () => { launchPlayback?.cancel(); setMessage("Playback preparation cancelled."); setFailure(null); };
  async function watch(resume = true) {
    const token = variant === 'tv' ? preparation?.claim(preparationId, cancel) : undefined;
    if (token === null) return;
    if (variant === 'tv') { setFailure(null); setMessage('Finding a playable source…'); }
    setWatching(true);
    try {
      const acquire = async (update: (message: string) => void, signal?: AbortSignal, onDeviceRegistered?: (deviceId: string) => void) => playbackHref(await acquireWatch(title, target, update, signal, { resume, directOnly: true, onDeviceRegistered }), context, { resume });
      if (launchPlayback) await launchPlayback.launch(context, acquire, setMessage);
      else window.location.assign(await acquire(setMessage));
    }
    catch (error) { setFailure('play'); setMessage(error instanceof Error ? error.message : failureMessage); }
    finally { setWatching(false); if (token !== undefined && token !== null) preparation?.release(token); }
  }
  return { watch, cancel, watching, blocked, launchPlayback };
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
