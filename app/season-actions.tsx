"use client";

import { useEffect, useState } from "react";
import { contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { playbackKey, readPlaybackHistory, setPlaybackWatchedMany, subscribePlaybackHistory } from "./playback-history";
import styles from "./title/title.module.css";

export function SeasonWatchedToggle({ title, episodes }: { title: ActionTitle; episodes: EpisodeActionTarget[] }) {
  const [watched, setWatched] = useState(0);
  useEffect(() => {
    const refresh = () => { const history = readPlaybackHistory(); setWatched(episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length); };
    refresh();
    return subscribePlaybackHistory(refresh);
  }, [episodes, title]);
  const complete = episodes.length > 0 && watched === episodes.length;
  return <button className={`${styles.watchedControl} ${complete ? styles.watchedControlActive : ""}`} type="button" aria-pressed={complete} onClick={() => setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), !complete)}>
    <span className={styles.settingIcon} aria-hidden="true">✓</span>
    <span className={styles.settingCopy}>
      <strong>{complete ? "Season watched" : "Mark season as watched"}</strong>
      <small>{watched} of {episodes.length} episodes watched</small>
    </span>
    <span className={styles.settingAction}>{complete ? "Undo" : "Mark all"}</span>
  </button>;
}
