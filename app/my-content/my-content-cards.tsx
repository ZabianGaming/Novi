"use client";

import { useState } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { myContentCardDetail } from "./my-content-model";
import styles from "./my-content.module.css";

/** An image that removes itself on error, leaving the styled tile underneath. */
function Artwork({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  // Thumbnails come from YouTube/Google or Novi's signed artwork route; Next's optimizer is not involved.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={styles.artwork} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** A 16:9 episode-style card: the video's thumbnail, or a title tile. */
export function VideoCard({ item }: { item: MyContentItem }) {
  return <AppLink className={styles.card} href={item.href} aria-label={`Play ${item.title}`}>
    <span className={styles.tile} aria-hidden="true"><span className={styles.tileTitle}>{item.title}</span><MobileIcon name="play" /><Artwork src={item.imageUrl} /></span>
    <span className={styles.copy}><strong>{item.title}</strong><small>{myContentCardDetail(item)}</small></span>
  </AppLink>;
}

/** A 2:3 poster card for a collection, like the home screen's media cards. */
export function CollectionCard({ collection }: { collection: MyContentCollection }) {
  const count = collection.items.length;
  return <AppLink className={styles.posterCard} href={`/my-content/collections/${collection.id}`} aria-label={`Open ${collection.name}`}>
    <span className={styles.poster} aria-hidden="true"><span className={styles.tileTitle}>{collection.name}</span><Artwork src={collection.posterUrl} /></span>
    <span className={styles.copy}><strong>{collection.name}</strong><small>{count === 1 ? "1 video" : `${count} videos`}</small></span>
  </AppLink>;
}
