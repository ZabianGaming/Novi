"use client";

import { useCallback, useEffect, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { isAdmin } from "@/modules/accounts/roles";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { myContentCardDetail } from "./my-content-model";
import { CollectionEditor } from "./collection-editor";
import { deleteCollectionRequest, moveCollectionRequest } from "./collection-requests";
import styles from "./my-content.module.css";

type Loaded = { items: MyContentItem[]; collections: MyContentCollection[]; collectionsAvailable: boolean; collectionsNeedMigration: boolean };
type Editing = { collection: MyContentCollection | null } | null;

function Card({ item }: { item: MyContentItem }) {
  return <AppLink className={styles.card} href={item.href} aria-label={`Play ${item.title}`}>
    <span className={styles.tile} aria-hidden="true"><MobileIcon name="play" /><span>{item.title}</span></span>
    <span className={styles.copy}><strong>{item.title}</strong><small>{myContentCardDetail(item)}</small></span>
  </AppLink>;
}

export function MyContentLibrary({ account }: { account: UserAccount }) {
  const admin = isAdmin(account);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void fetch("/api/v1/my-content", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await response.json().catch(() => null) as (Loaded & { detail?: string }) | null;
      if (!response.ok || !Array.isArray(body?.items)) throw new Error(body?.detail || "My Content could not be loaded.");
      if (!controller.signal.aborted) setData({ items: body.items, collections: body.collections ?? [], collectionsAvailable: body.collectionsAvailable !== false, collectionsNeedMigration: body.collectionsNeedMigration === true });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "My Content could not be loaded.");
    });
    return () => controller.abort();
  }, [revision]);

  async function act(run: () => Promise<unknown>) {
    setBusy(true); setActionError("");
    try { await run(); reload(); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "The collection could not be updated."); }
    finally { setBusy(false); }
  }
  function remove(collection: MyContentCollection) {
    if (!window.confirm(`Delete the collection "${collection.name}"? The videos stay in AirLock.`)) return;
    void act(() => deleteCollectionRequest(collection.id));
  }

  const collections = data?.collections ?? [];
  const visible = admin ? collections : collections.filter((collection) => collection.items.length);

  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="My Content" mobileBack={{ href: "/playlists", label: "Back to Playlists" }} />
    <div className={styles.pageHeading}>
      <div><h1>My Content</h1><p>Personal videos saved to TorBox AirLock.</p></div>
      {admin && data?.collectionsAvailable ? <div className={styles.adminControls}><button className={styles.primaryButton} type="button" disabled={busy} onClick={() => setEditing({ collection: null })}><MobileIcon name="plus" />New collection</button></div> : null}
    </div>
    {admin && data && !data.collectionsAvailable ? <p className={styles.notice} role="status">{data.collectionsNeedMigration ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly."}</p> : null}
    {actionError ? <p className={styles.error} role="alert">{actionError}</p> : null}
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading My Content…" rows={4} />
      : <>
        {visible.map((collection, index) => <section key={collection.id} className={styles.collection} aria-labelledby={`collection-${collection.id}`}>
          <div className={styles.collectionHeading}>
            <div><h2 id={`collection-${collection.id}`}>{collection.name}</h2>{collection.description ? <p>{collection.description}</p> : null}
              {admin && collection.missing.length ? <small className={styles.missing}>{collection.missing.length === 1 ? "1 video is" : `${collection.missing.length} videos are`} no longer in AirLock.</small> : null}</div>
            {admin ? <div className={styles.adminControls}>
              <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => setEditing({ collection })}>Edit</button>
              <button className={styles.secondaryButton} type="button" disabled={busy || index === 0} aria-label={`Move ${collection.name} up`} onClick={() => void act(() => moveCollectionRequest(collection.id, "up"))}>↑</button>
              <button className={styles.secondaryButton} type="button" disabled={busy || index === visible.length - 1} aria-label={`Move ${collection.name} down`} onClick={() => void act(() => moveCollectionRequest(collection.id, "down"))}>↓</button>
              <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => remove(collection)}>Delete</button>
            </div> : null}
          </div>
          {collection.items.length ? <ul className={styles.row}>{collection.items.map((item) => <li key={item.id}><Card item={item} /></li>)}</ul>
            : <p className={styles.muted}>No videos yet. Choose Edit to add some.</p>}
        </section>)}
        <section className={styles.collection} aria-labelledby="all-saved-videos">
          {visible.length ? <div className={styles.collectionHeading}><h2 id="all-saved-videos">All saved videos</h2></div> : null}
          {!data.items.length ? <div className={styles.empty}><h2>No videos saved yet</h2><p>No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.</p></div>
            : <ul className={styles.grid}>{data.items.map((item) => <li key={item.id}><Card item={item} /></li>)}</ul>}
        </section>
      </>}
    {admin && data ? <CollectionEditor open={editing !== null} collection={editing?.collection ?? null} all={data.items} onClose={() => setEditing(null)} onSaved={reload} /> : null}
  </main>;
}
