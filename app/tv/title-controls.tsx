"use client";
import { useEffect, useRef } from "react";
import { TvButton, TvStatus } from "./controls";
import { TvIcon } from "./icons";
import { WatchlistButton } from "../watchlist-button";
import type { ActionTitle } from "../acquisition-client";
import foundation from "./foundation.module.css";
import styles from "./title-screen.module.css";

export type TvActionFailure = "play" | "watched" | null;
type PlaybackActions = { label: string; loaded: boolean; watching: boolean; blocked: boolean; restart: boolean; message: string | null; failure: TvActionFailure; onPlay: (resume?: boolean) => void; onCancel: () => void };
function usePreparationFocus(watching: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {if (watching && !document.querySelector('dialog[open],[aria-modal="true"]')) ref.current?.querySelector<HTMLElement>('[data-episode-cancel]')?.focus();},[watching]);
  return ref;
}
export function tvPreparationMessage(message: string | null) {
  if (/search|find|look/i.test(message || '')) return 'Finding a playable source…';
  if (/device|resolve|ready|start/i.test(message || '')) return 'Preparing playback for your TV…';
  return 'Preparing this title for playback…';
}
function ActionStatus({watching,loaded,message,failure,blocked,onPlay}: Pick<PlaybackActions,'watching'|'loaded'|'message'|'failure'|'blocked'|'onPlay'>) {
  if (failure) return <div className={styles.feedback}><TvStatus error>{failure === 'play' ? 'Playback couldn’t start. Check your connection and try again.' : 'Could not confirm watched status. Refresh to check its current value.'}</TvStatus>{failure === 'play' ? <TvButton icon="play" data-tv-key="retry" disabled={blocked || watching} onClick={event => {event.currentTarget.closest('[data-tv-title],[data-episode-actions]')?.querySelector<HTMLElement>('button[data-novi-action="play"],button[data-episode-play]')?.focus({preventScroll:true});onPlay(true);}}>Try playback again</TvButton> : <TvButton icon="forward" data-tv-key="refresh-status" onClick={() => window.location.reload()}>Refresh status</TvButton>}</div>;
  if (watching) return <div className={styles.feedback}><TvStatus>{tvPreparationMessage(message)}</TvStatus></div>;
  if (!loaded) return <p className={styles.quiet} role="status">Loading viewing progress…</p>;
  if (/cancel/i.test(message || '')) return <p className={styles.quiet} role="status">Playback preparation cancelled.</p>;
  return null;
}
export function TvTitleActionBar(props: PlaybackActions & { title: ActionTitle; available: boolean; availability: string; completed: boolean; marking: boolean; canMark: boolean; watchedLabel: string; onWatched: () => void }) {
  const ref = usePreparationFocus(props.watching);
  return <div ref={ref} data-tv-title={`${props.title.mediaType}:${props.title.tvdbId}`} data-tv-history-ready={props.loaded} className={styles.actions}>
    <div data-tv-region="title-playback" className={styles.actionRow}>
      {props.available ? <TvButton primary icon="play" data-novi-action="play" data-tv-key="play" data-tv-primary-ready={props.loaded && !props.blocked} busy={props.watching} disabled={!props.loaded || props.blocked} onClick={() => props.onPlay(true)}>{props.loaded ? props.label : 'Loading playback…'}</TvButton> : <TvStatus>{props.availability}</TvStatus>}
      {props.available && props.restart ? <TvButton icon="back" data-restart="" data-tv-key="restart" disabled={!props.loaded || props.watching || props.blocked} onClick={() => props.onPlay(false)}>Start over</TvButton> : null}
      {props.watching ? <TvButton icon="close" data-episode-cancel="" data-tv-key="cancel" onClick={props.onCancel}>Cancel preparation</TvButton> : null}
    </div>
    <div data-tv-region="title-library" className={styles.actionRow}>
      <WatchlistButton className={foundation.button} leadingIcon={<span className={foundation.icon}><TvIcon name="list" /></span>} showError item={{mediaType:props.title.mediaType,mediaId:String(props.title.tvdbId),title:props.title.name,imageUrl:props.title.imageUrl || null,year:props.title.year,metadata:{releaseDate:props.title.releaseDate || null,overview:props.title.overview || null}}} />
      {props.canMark ? <TvButton icon="check" data-tv-key="watched" aria-label={props.watchedLabel} aria-pressed={props.completed} busy={props.marking} disabled={!props.loaded || props.blocked || props.watching} onClick={props.onWatched}>{props.completed ? 'Mark unwatched' : 'Mark watched'}</TvButton> : null}
    </div>
    <ActionStatus {...props} />
  </div>;
}
export function TvEpisodeActionBar(props: PlaybackActions & { episodeKey: string; completed: boolean; marking: boolean; available: boolean; availability: string; progress: number | null; onWatched: () => void }) {
  const ref = usePreparationFocus(props.watching);
  return <div ref={ref} data-episode-actions="" className={styles.episodeControls}>
    <div data-tv-region={`episode:${props.episodeKey}`} className={styles.actionRow}>
      {props.available ? <TvButton primary icon="play" data-episode-play="" data-tv-key="play" data-tv-primary-ready={props.loaded && !props.blocked} disabled={!props.loaded || props.blocked} busy={props.watching} onClick={() => props.onPlay(true)}>{props.label}</TvButton> : <span className={styles.quiet}>{props.availability}</span>}
      {props.available && props.restart ? <TvButton icon="back" data-restart="" data-tv-key="restart" disabled={!props.loaded || props.watching || props.blocked} onClick={() => props.onPlay(false)}>Start over</TvButton> : null}
      {props.watching ? <TvButton icon="close" data-episode-cancel="" data-tv-key="cancel" onClick={props.onCancel}>Cancel preparation</TvButton> : null}
      <TvButton icon="check" data-tv-key="watched" aria-label={props.completed ? 'Mark episode unwatched' : 'Mark episode watched'} aria-pressed={props.completed} busy={props.marking} disabled={!props.loaded || props.blocked || props.watching} onClick={props.onWatched}>{props.completed ? 'Mark unwatched' : 'Mark watched'}</TvButton>
    </div>
    {props.loaded && (props.completed || props.progress !== null) ? <div className={styles.progress}><span>{props.completed ? 'Watched' : `${props.progress}% watched`}</span><div role="progressbar" aria-label="Episode watched progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={props.completed ? 100 : props.progress || 0}><span style={{width:`${props.completed ? 100 : props.progress || 0}%`}} /></div></div> : null}
    <ActionStatus {...props} loaded />
  </div>;
}
