"use client";

import { useEffect, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { MyContentItem } from "@/modules/my-content/library";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { myContentCardDetail } from "./my-content-model";
import styles from "./my-content.module.css";

export function MyContentLibrary({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<MyContentItem[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void fetch("/api/v1/my-content", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await response.json().catch(() => null) as { items?: MyContentItem[]; detail?: string } | null;
      if (!response.ok || !Array.isArray(body?.items)) throw new Error(body?.detail || "My Content could not be loaded.");
      if (!controller.signal.aborted) setItems(body.items);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "My Content could not be loaded.");
    });
    return () => controller.abort();
  }, [retry]);

  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="My Content" mobileBack={{ href: "/playlists", label: "Back to Playlists" }} />
    <div className={styles.pageHeading}><h1>My Content</h1><p>Personal videos saved to TorBox AirLock.</p></div>
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>
      : items === null ? <ListSkeleton label="Loading My Content…" rows={4} />
      : !items.length ? <div className={styles.empty}><h2>No videos saved yet</h2><p>No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.</p></div>
      : <ul className={styles.grid}>{items.map((item) => <li key={item.id}>
        <AppLink className={styles.card} href={item.href} aria-label={`Play ${item.title}`}>
          <span className={styles.tile} aria-hidden="true"><MobileIcon name="play" /><span>{item.title}</span></span>
          <span className={styles.copy}><strong>{item.title}</strong><small>{myContentCardDetail(item)}</small></span>
        </AppLink>
      </li>)}</ul>}
  </main>;
}
