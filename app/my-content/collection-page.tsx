"use client";

import { useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { isAdmin } from "@/modules/accounts/roles";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { CollectionEditor } from "./collection-editor";
import { VideoCard } from "./my-content-cards";
import { deleteCollectionRequest } from "./collection-requests";
import { useMyContent } from "./use-my-content";
import styles from "./my-content.module.css";

/** One collection: its wallpaper as a backdrop, its description, then its videos as episodes. */
export function CollectionPage({ account, id }: { account: UserAccount; id: string }) {
  const admin = isAdmin(account);
  const { data, error, reload } = useMyContent();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const collection = data?.collections.find((entry) => entry.id === id) ?? null;
  const available = collection && (admin || collection.items.length);

  async function remove() {
    if (!collection || !window.confirm(`Delete the collection "${collection.name}"? The videos stay in AirLock.`)) return;
    setBusy(true); setActionError("");
    try { await deleteCollectionRequest(collection.id); window.location.assign("/my-content"); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "The collection could not be deleted."); setBusy(false); }
  }

  return <main className={`${styles.page} ${styles.collectionPage}`}>
    <CatalogHeader section="my-content" account={account} mobileTitle={collection?.name ?? "Collection"} mobileBack={{ href: "/my-content", label: "Back to My Content" }} />
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading collection…" rows={4} />
      : !available || !collection ? <div className={styles.empty}><h2>This collection isn&apos;t available.</h2><p>It may have been deleted, or it has no videos yet.</p><AppLink className={styles.secondaryButton} href="/my-content">Back to My Content</AppLink></div>
      : <>
        <section className={styles.hero} aria-labelledby="collection-title">
          {collection.wallpaperUrl ? <span className={styles.heroArt} aria-hidden="true" style={{ backgroundImage: `url("${collection.wallpaperUrl.replace(/"/g, "%22")}")` }} /> : null}
          <div className={styles.heroCopy}>
            <AppLink className={styles.backLink} href="/my-content"><MobileIcon name="back" />My Content</AppLink>
            <h1 id="collection-title">{collection.name}</h1>
            {collection.description ? <p>{collection.description}</p> : null}
            <small>{collection.items.length === 1 ? "1 video" : `${collection.items.length} videos`}</small>
            {admin && collection.missing.length ? <small className={styles.missing}>{collection.missing.length === 1 ? "1 video is" : `${collection.missing.length} videos are`} no longer in AirLock.</small> : null}
            {admin ? <span className={styles.adminControls}>
              <button className={styles.primaryButton} type="button" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
              <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => void remove()}>Delete</button>
            </span> : null}
          </div>
        </section>
        {actionError ? <p className={styles.error} role="alert">{actionError}</p> : null}
        {collection.items.length ? <ul className={styles.grid}>{collection.items.map((item) => <li key={item.id}><VideoCard item={item} progress={data.progress[item.id]} from={`/my-content/collections/${collection.id}`} /></li>)}</ul>
          : <p className={styles.muted}>No videos yet. Choose Edit to add some.</p>}
        {admin ? <CollectionEditor open={editing} collection={collection} all={data.items} artworkNeedsMigration={data.artworkNeedsMigration} onClose={() => setEditing(false)} onSaved={reload} /> : null}
      </>}
  </main>;
}
