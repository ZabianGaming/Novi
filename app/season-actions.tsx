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
  // The button lives inside a <summary>; without preventDefault the click would
  // also collapse the season the viewer just acted on.
  return <button className={styles.watchedToggle} type="button" onClick={(event) => { event.preventDefault(); setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), !complete); }}>{complete ? "Mark season unwatched" : "Mark season watched"}</button>;
}
