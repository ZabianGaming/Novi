"use client";

import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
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
  return <img className={styles.artwork} src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />;
}

/** Choosing videos on All content: the card toggles instead of playing. */
export type CardSelect = { selected: boolean; onToggle: () => void };
/** Reorder mode on a collection: the card wiggles, drags, moves with the keyboard and has a remove badge. */
export type CardReorder = {
  index: number; dragging: boolean; grabbed: boolean;
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onRemove: () => void;
};

/**
 * A 16:9 episode-style card: the video's thumbnail (or a title tile), with how far you got.
 * `from` is the My Content page showing the card, so closing the player returns there.
 * `actions` are small buttons in the top-right corner, shown on hover or focus (always on touch).
 */
export function VideoCard({ item, progress, from, actions, select, reorder }: { item: MyContentItem; progress?: CardProgress; from: string; actions?: ReactNode; select?: CardSelect; reorder?: CardReorder }) {
  const fraction = progressFraction(progress);
  const detail = myContentCardDetail(item, progress);
  const body = <>
    <span className={styles.tile} aria-hidden="true">
      <span className={styles.tileTitle}>{item.title}</span>
      {select ? <span className={styles.selectMark} data-selected={select.selected || undefined}>{select.selected ? <MobileIcon name="check" /> : null}</span> : reorder ? <span className={styles.dragHandle}>⋮⋮</span> : <MobileIcon name="play" />}
      <Artwork src={item.imageUrl} />
      {fraction !== null ? <i className={styles.progressTrack}><b style={{ width: `${Math.max(2, fraction * 100)}%` }} /></i> : null}
      {progress?.completed ? <em className={styles.watchedBadge}>Watched</em> : null}
    </span>
    <span className={styles.copy}><strong>{item.title}</strong><small>{detail}</small></span>
  </>;

  if (reorder) {
    // Each card wiggles slightly out of step with its neighbours, like the iOS home screen.
    const style = { "--wiggle-delay": `${-((reorder.index * 97) % 260)}ms`, "--wiggle-duration": `${250 + ((reorder.index * 37) % 60)}ms` } as CSSProperties;
    return <div className={styles.videoCard} data-reorder-id={item.id} data-dragging={reorder.dragging || undefined} data-grabbed={reorder.grabbed || undefined} style={style}>
      <div className={`${styles.card} ${styles.reorderCard}`} role="button" tabIndex={0} aria-roledescription="movable video" aria-pressed={reorder.grabbed}
        aria-label={`${item.title}. ${reorder.grabbed ? "Picked up; use the arrow keys to move, Space to drop." : "Press Space to pick up and move."}`}
        onPointerDown={reorder.onPointerDown} onKeyDown={reorder.onKeyDown}>{body}</div>
      <button type="button" className={styles.removeBadge} aria-label={`Remove ${item.title} from this collection`} onPointerDown={(event) => event.stopPropagation()} onClick={reorder.onRemove}><MobileIcon name="trash" /></button>
    </div>;
  }
  if (select) {
    return <div className={styles.videoCard} data-selected={select.selected || undefined}>
      <button type="button" className={`${styles.card} ${styles.selectCard}`} aria-pressed={select.selected} aria-label={`Select ${item.title}`} onClick={select.onToggle}>{body}</button>
    </div>;
  }
  return <div className={styles.videoCard}>
    <AppLink className={styles.card} href={myContentWatchHref(item.href, from)} aria-label={`${fraction !== null ? "Resume" : "Play"} ${item.title}${detail ? `, ${detail}` : ""}`}>{body}</AppLink>
    {actions ? <span className={styles.cardCorner}>{actions}</span> : null}
    {fraction !== null ? <AppLink className={styles.startOver} href={myContentWatchHref(item.href, from, true)}>Start over</AppLink> : null}
  </div>;
}

/** A small round button for a card's corner. */
export function CornerButton({ icon, label, onClick }: { icon: "pencil" | "plus"; label: string; onClick: () => void }) {
  return <button type="button" className={styles.cornerButton} aria-label={label} title={label} onClick={onClick}><MobileIcon name={icon} /></button>;
}

/** A 2:3 poster card for a collection, like the home screen's media cards. */
export function CollectionCard({ collection }: { collection: MyContentCollection }) {
  const count = collection.items.length;
  return <AppLink className={styles.posterCard} href={`/my-content/collections/${collection.id}`} aria-label={`Open ${collection.name}`}>
    <span className={styles.poster} aria-hidden="true"><span className={styles.tileTitle}>{collection.name}</span><Artwork src={collection.posterUrl} /></span>
    <span className={styles.copy}><strong>{collection.name}</strong><small>{count === 1 ? "1 video" : `${count} videos`}</small></span>
  </AppLink>;
}
