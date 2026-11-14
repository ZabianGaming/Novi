"use client";

import type { UserAccount } from "@/modules/accounts/model";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { VideoCard } from "./my-content-cards";
import { useMyContent } from "./use-my-content";
import styles from "./my-content.module.css";

/** Every saved video, newest first. */
export function AllContent({ account }: { account: UserAccount }) {
  const { data, error, reload } = useMyContent();
  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="All content" mobileBack={{ href: "/my-content", label: "Back to My Content" }} />
    <div className={styles.pageHeading}>
      <div><AppLink className={styles.backLink} href="/my-content"><MobileIcon name="back" />My Content</AppLink><h1>All content</h1><p>Every video saved to TorBox AirLock.</p></div>
    </div>
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading My Content…" rows={4} />
      : !data.items.length ? <div className={styles.empty}><h2>No videos saved yet</h2><p>No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.</p></div>
      : <ul className={styles.grid}>{data.items.map((item) => <li key={item.id}><VideoCard item={item} progress={data.progress[item.id]} from="/my-content/all" /></li>)}</ul>}
  </main>;
}
