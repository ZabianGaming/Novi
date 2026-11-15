"use client";

import { useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { isAdmin } from "@/modules/accounts/roles";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { missingVideos } from "./my-content-model";
import { removeFromCollectionsRequest } from "./collection-requests";
import { ConfirmDialog } from "./video-dialogs";
import { useMyContent } from "./use-my-content";
import styles from "./my-content.module.css";

const seenOn = (value: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
};

/** Videos that collections still list but TorBox no longer has, with the names Novi kept so they can be found again. */
export function MissingVideosPage({ account }: { account: UserAccount }) {
  const admin = isAdmin(account);
  const { data, error, reload } = useMyContent();
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false); const [actionError, setActionError] = useState("");
  const videos = data ? missingVideos(data.collections) : [];

  async function remove() {
    if (!removing) return;
    setBusy(true); setActionError("");
    try { await removeFromCollectionsRequest(removing.id); setRemoving(null); reload(); }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : "The video could not be removed."); }
    finally { setBusy(false); }
  }

  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="Missing videos" mobileBack={{ href: "/my-content", label: "Back to My Content" }} />
    <div className={styles.pageHeading}>
      <div><AppLink className={styles.backLink} href="/my-content"><MobileIcon name="back" />My Content</AppLink><h1>Missing videos</h1>
        <p>Videos your collections list that are no longer in TorBox AirLock. Use the names to find them again.</p></div>
    </div>
    {!admin ? <div className={styles.empty}><h2>For administrators</h2><p>Only administrators can see missing videos.</p></div>
      : error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading missing videos…" rows={3} />
      : !videos.length ? <div className={styles.empty}><h2>Nothing missing</h2><p>Every video in your collections is still in AirLock.</p></div>
      : <ul className={styles.missingList}>{videos.map((video) => {
        const title = video.title ?? video.fileName ?? "Unknown video";
        const seen = seenOn(video.lastSeenAt);
        return <li key={video.id}>
          <div className={styles.missingCopy}>
            <strong>{title}</strong>
            <dl>
              <dt>File</dt><dd>{video.fileName ?? "Not recorded"}</dd>
              <dt>Download</dt><dd>{video.downloadName ?? "Not recorded"}</dd>
              <dt>Last seen</dt><dd>{seen ?? "Not recorded"}</dd>
              <dt>In</dt><dd>{video.collections.map((collection, index) => <span key={collection.id}>{index ? ", " : ""}<AppLink href={`/my-content/collections/${collection.id}`}>{collection.name}</AppLink></span>)}</dd>
            </dl>
          </div>
          <button className={styles.secondaryButton} type="button" onClick={() => { setActionError(""); setRemoving({ id: video.id, title }); }}>Remove from collections</button>
        </li>;
      })}</ul>}
    {!data?.namesAvailable && admin && data ? <p className={styles.muted}>Names are kept once the owner runs the My Content video names migration; until then, videos removed earlier show as unknown.</p> : null}
    <ConfirmDialog open={Boolean(removing)} title={`Remove "${removing?.title ?? ""}"?`} confirmLabel="Remove" busy={busy} error={actionError} onConfirm={() => void remove()} onCancel={() => setRemoving(null)}>
      <p>This takes it out of every collection. Novi then forgets its names at the next monthly cleanup.</p>
    </ConfirmDialog>
  </main>;
}
