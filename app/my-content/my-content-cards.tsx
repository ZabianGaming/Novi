"use client";

import { useState } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { myContentCardDetail, progressFraction, type CardProgress } from "./my-content-model";
import { myContentWatchHref } from "../watch/playback-target";
import styles from "./my-content.module.css";

/** An image that removes itself on error, leaving the styled tile underneath. */
function Artwork({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  // Thumbnails come from YouTube/Google or Novi's signed artwork route; Next's optimizer is not involved.
  return <img className={styles.artwork} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** A 16:9 episode-style card: the video's thumbnail (or a title tile), with how far you got. */
/** `from` is the My Content page showing the card, so closing the player returns there. */
export function VideoCard({ item, progress, from }: { item: MyContentItem; progress?: CardProgress; from: string }) {
  const fraction = progressFraction(progress);
  const detail = myContentCardDetail(item, progress);
  return <div className={styles.videoCard}>
    <AppLink className={styles.card} href={myContentWatchHref(item.href, from)} aria-label={`${fraction !== null ? "Resume" : "Play"} ${item.title}${detail ? `, ${detail}` : ""}`}>
      <span className={styles.tile} aria-hidden="true">
        <span className={styles.tileTitle}>{item.title}</span><MobileIcon name="play" /><Artwork src={item.imageUrl} />
        {fraction !== null ? <i className={styles.progressTrack}><b style={{ width: `${Math.max(2, fraction * 100)}%` }} /></i> : null}
        {progress?.completed ? <em className={styles.watchedBadge}>Watched</em> : null}
      </span>
      <span className={styles.copy}><strong>{item.title}</strong><small>{detail}</small></span>
    </AppLink>
    {fraction !== null ? <AppLink className={styles.startOver} href={myContentWatchHref(item.href, from, true)}>Start over</AppLink> : null}
  </div>;
}

/** A 2:3 poster card for a collection, like the home screen's media cards. */
export function CollectionCard({ collection }: { collection: MyContentCollection }) {
  const count = collection.items.length;
  return <AppLink className={styles.posterCard} href={`/my-content/collections/${collection.id}`} aria-label={`Open ${collection.name}`}>
    <span className={styles.poster} aria-hidden="true"><span className={styles.tileTitle}>{collection.name}</span><Artwork src={collection.posterUrl} /></span>
    <span className={styles.copy}><strong>{collection.name}</strong><small>{count === 1 ? "1 video" : `${count} videos`}</small></span>
  </AppLink>;
}
