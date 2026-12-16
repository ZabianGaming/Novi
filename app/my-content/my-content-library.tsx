"use client";

import { useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { isAdmin } from "@/modules/accounts/roles";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { CollectionEditor } from "./collection-editor";
import { ImportVideos } from "./import-videos";
import { CollectionCard } from "./my-content-cards";
import { moveCollectionRequest } from "./collection-requests";
import { useMyContent } from "./use-my-content";
import styles from "./my-content.module.css";

/** My Content home: the collections as poster cards, plus a way to see every video. */
export function MyContentLibrary({ account }: { account: UserAccount }) {
  const admin = isAdmin(account);
  const { data, error, reload, refreshImports } = useMyContent();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  async function move(id: string, direction: "up" | "down") {
    setBusy(true); setActionError("");
    try { await moveCollectionRequest(id, direction); reload(); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "The collection could not be moved."); }
    finally { setBusy(false); }
  }

  const visible = (data?.collections ?? []).filter((collection) => admin || collection.items.length);

  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="My Content" mobileBack={{ href: "/playlists", label: "Back to Playlists" }} />
    <div className={styles.pageHeading}>
      <div><h1>My Content</h1><p>Personal videos from TorBox, organized into collections.</p></div>
      <div className={styles.headingActions}>
        <AppLink className={styles.secondaryButton} href="/my-content/all">View all content</AppLink>
        {admin && data?.collectionsAvailable ? <span className={styles.adminControls}>
          <button className={`${styles.primaryButton} ${styles.importDesktop}`} type="button" onClick={() => setImporting(true)}>Import videos</button>
          <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => setCreating(true)}><MobileIcon name="plus" />New collection</button>
        </span> : null}
      </div>
    </div>
    {admin && data && !data.collectionsAvailable ? <p className={styles.notice} role="status">{data.collectionsNeedMigration ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly."}</p> : null}
    {actionError ? <p className={styles.error} role="alert">{actionError}</p> : null}
    {admin && data?.collectionsAvailable ? <ImportVideos open={importing} collections={data.collections} onClose={() => setImporting(false)} onImported={refreshImports} /> : null}
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading My Content…" rows={4} />
      : !visible.length ? <div className={styles.empty}><h2>No collections yet</h2><p>{admin ? "Create a collection to group your saved videos." : "Collections will appear here."} Every saved video is under View all content.</p><AppLink className={styles.secondaryButton} href="/my-content/all">View all content</AppLink></div>
      : <ul className={styles.posterGrid}>{visible.map((collection, index) => <li key={collection.id}>
        <CollectionCard collection={collection} />
        {admin ? <span className={`${styles.adminControls} ${styles.cardActions}`}>
          <button className={styles.secondaryButton} type="button" disabled={busy || index === 0} aria-label={`Move ${collection.name} earlier`} onClick={() => void move(collection.id, "up")}>←</button>
          <button className={styles.secondaryButton} type="button" disabled={busy || index === visible.length - 1} aria-label={`Move ${collection.name} later`} onClick={() => void move(collection.id, "down")}>→</button>
        </span> : null}
      </li>)}</ul>}
    {admin && data ? <CollectionEditor open={creating} collection={null} artworkNeedsMigration={data.artworkNeedsMigration} onClose={() => setCreating(false)} onSaved={reload} /> : null}
  </main>;
}
