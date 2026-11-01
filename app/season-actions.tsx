"use client";

import { useEffect, useState } from "react";
import { contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { playbackKey, readPlaybackHistory, setPlaybackWatchedMany, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import styles from "./title/title.module.css";

export function SeasonWatchedToggle({ title, episodes, onToggle }: { title: ActionTitle; episodes: EpisodeActionTarget[]; onToggle?: () => void }) {
  const [history, setHistory] = useState<PlaybackHistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = () => setHistory(readPlaybackHistory());
    refresh();
    void syncPlaybackHistory().then(value => { if (active) setHistory(value); }).finally(() => { if (active) setLoaded(true); });
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { active = false; unsubscribe(); };
  }, []);
  const watched = episodes.filter(episode => history.find(item => item.key === playbackKey(contextFor(title, episode)))?.completed).length;
  const complete = episodes.length > 0 && watched === episodes.length;
  const season = episodes[0]?.seasonNumber;
  const label = season === 0 ? "specials" : season === undefined ? "season" : `season ${season}`;
  async function toggle() {
    if (!loaded || saving || !episodes.length) return;
    onToggle?.();
    setSaving(true); setMessage("");
    try {
      const saved = await setPlaybackWatchedMany(episodes.map(episode => contextFor(title, episode)), !complete);
      if (!saved) setMessage("Could not confirm this change. Reconnect and reload to check its status.");
    } catch { setMessage("Could not update this season. Please try again."); }
    finally { setSaving(false); }
  }
  return <div className={styles.seasonWatchAction}>
    <button className={styles.seasonWatchedButton} type="button" aria-label={`Mark ${label} ${complete ? "unwatched" : "watched"}`} aria-pressed={complete} aria-busy={saving} disabled={!loaded || saving || !episodes.length} onClick={() => void toggle()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg>
      <span>{saving ? "Saving…" : complete ? "Mark unwatched" : "Mark watched"}</span>
    </button>
    {message ? <span className={styles.seasonWatchMessage} role="status">{message}</span> : null}
  </div>;
}
