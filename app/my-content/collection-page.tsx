"use client";

import { useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { MyContentItem } from "@/modules/my-content/library";
import { isAdmin } from "@/modules/accounts/roles";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { CollectionEditor } from "./collection-editor";
import { CornerButton, VideoCard } from "./my-content-cards";
import { saveCollectionRequest } from "./collection-requests";
import { reorderedRefs } from "./my-content-model";
import { RenameDialog } from "./video-dialogs";
import { useMyContent } from "./use-my-content";
import { useReorder } from "./use-reorder";
import styles from "./my-content.module.css";

/** One collection: its wallpaper as a backdrop, its description, then its videos as episodes. */
export function CollectionPage({ account, id }: { account: UserAccount; id: string }) {
  const admin = isAdmin(account);
  const { data, error, reload } = useMyContent();
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState<MyContentItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const grid = useRef<HTMLUListElement>(null);
  const reorder = useReorder(grid);
  const collection = data?.collections.find((entry) => entry.id === id) ?? null;
  const available = collection && (admin || collection.items.length);
  const from = `/my-content/collections/${id}`;

  async function saveOrder() {
    if (!collection || !reorder.order) return;
    setBusy(true); setActionError("");
    try {
      await saveCollectionRequest(collection.id, { items: reorderedRefs(reorder.order, collection.refs ?? [], collection.missing.map((video) => video.id)) });
      reorder.end(); reload();
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "The new order could not be saved."); }
    finally { setBusy(false); }
  }

  const byId = new Map((collection?.items ?? []).map((item) => [item.id, item]));
  const shown = reorder.order ? reorder.order.flatMap((entry) => byId.get(entry) ?? []) : collection?.items ?? [];
  const removed = reorder.order && collection ? collection.items.length - reorder.order.length : 0;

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
            {admin && collection.missing.length ? <small className={styles.missing}>{collection.missing.length === 1 ? "1 video is" : `${collection.missing.length} videos are`} unavailable. <AppLink href="/my-content/missing">View</AppLink></small> : null}
            {admin ? <span className={styles.adminControls}>
              {reorder.order ? <>
                <button className={styles.primaryButton} type="button" disabled={busy} onClick={() => void saveOrder()}>{busy ? "Saving…" : "Save changes"}</button>
                <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => { reorder.end(); setActionError(""); }}>Cancel</button>
              </> : <>
                <button className={styles.primaryButton} type="button" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
                {collection.items.length ? <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => reorder.begin(collection.items.map((item) => item.id))}>Reorder</button> : null}
              </>}
            </span> : null}
          </div>
        </section>
        {actionError ? <p className={styles.error} role="alert">{actionError}</p> : null}
        <p className={styles.visuallyHidden} aria-live="polite">{reorder.order ? reorder.announcement : ""}</p>
        {reorder.order && removed ? <p className={styles.muted} role="status">{removed === 1 ? "1 video" : `${removed} videos`} will be removed from this collection when you save. Videos in AirLock are still available in All content.</p> : null}
        {shown.length ? <ul ref={grid} className={styles.grid} data-reordering={reorder.order ? "" : undefined}>{shown.map((item, index) => <li key={item.id}>
          <VideoCard item={item} progress={data.progress[item.id]} from={from}
            actions={admin && data.namesAvailable && !reorder.order ? <CornerButton icon="pencil" label={`Rename ${item.title}`} onClick={() => setRenaming(item)} /> : undefined}
            reorder={reorder.order ? {
              index, dragging: reorder.dragging === item.id, grabbed: reorder.grabbed === item.id,
              onPointerDown: (event) => reorder.pointerDown(item.id, event), onKeyDown: (event) => reorder.keyDown(item.id, item.title, event),
              onRemove: () => reorder.remove(item.id),
            } : undefined} />
        </li>)}</ul>
          : reorder.order ? <p className={styles.muted}>Every video will be removed from this collection when you save.</p>
          : <p className={styles.muted}>No videos yet. Add some from <AppLink href="/my-content/all">All content</AppLink>.</p>}
        {admin ? <CollectionEditor open={editing} collection={collection} artworkNeedsMigration={data.artworkNeedsMigration} onClose={() => setEditing(false)} onSaved={reload} onDeleted={() => window.location.assign("/my-content")} /> : null}
        {admin ? <RenameDialog item={renaming} onClose={() => setRenaming(null)} onSaved={reload} /> : null}
      </>}
  </main>;
}
