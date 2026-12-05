"use client";
import { useEffect, useState } from "react";
import { WatchlistButton } from "../watchlist-button";
import styles from "./books.module.css";

export function BookActions({ bookId, title, author, authorId, coverUrl, year }: { bookId: string; title: string; author: string; authorId: string | null; coverUrl: string | null; year: string | null }) {
  const [followed, setFollowed] = useState(false);
  useEffect(() => { if (!authorId) return; void fetch("/api/v1/audiobooks/follows", { cache: "no-store" }).then((response) => response.json()).then((value) => { const payload = value as { items?: Array<{ authorId: string }> }; setFollowed(Boolean(payload.items?.some((item) => item.authorId === authorId))); }).catch(() => undefined); }, [authorId]);

  async function toggleFollow() { if (!authorId) return; const next = !followed; setFollowed(next); const response = await fetch("/api/v1/audiobooks/follows", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ authorId, authorName: author, followed: next }) }); if (!response.ok) setFollowed(!next); }

  return <div className={styles.actions}>
    <span>Audiobook playback isn&apos;t available in Novi yet.</span>
    <WatchlistButton className={styles.secondary} item={{ mediaType: "book", mediaId: bookId, title, imageUrl: coverUrl, year, metadata: { author, authorId } }} />
    {authorId ? <button className={styles.follow} onClick={() => void toggleFollow()}>{followed ? "✓ Following author" : "+ Follow author"}</button> : null}
  </div>;
}
