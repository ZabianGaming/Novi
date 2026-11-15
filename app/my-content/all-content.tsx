"use client";

import { useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { MyContentItem } from "@/modules/my-content/library";
import { isAdmin } from "@/modules/accounts/roles";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { AppLink } from "../app-link";
import { MobileIcon } from "../mobile-icon";
import { CornerButton, VideoCard } from "./my-content-cards";
import { CollectionPicker, RenameDialog } from "./video-dialogs";
import { useMyContent } from "./use-my-content";
import styles from "./my-content.module.css";

/** Every saved video, newest first. Administrators rename videos and put them into collections here. */
export function AllContent({ account }: { account: UserAccount }) {
  const admin = isAdmin(account);
  const { data, error, reload } = useMyContent();
  const [renaming, setRenaming] = useState<MyContentItem | null>(null);
  const [picking, setPicking] = useState<string[] | null>(null);
  /** Choosing several videos at once (Edit); null when not choosing. */
  const [selected, setSelected] = useState<string[] | null>(null);
  const [status, setStatus] = useState("");
  const manage = admin && Boolean(data?.collectionsAvailable);

  function toggle(id: string) { setSelected((current) => current ? current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id] : current); }

  return <main className={styles.page}>
    <CatalogHeader section="my-content" account={account} mobileTitle="All content" mobileBack={{ href: "/my-content", label: "Back to My Content" }} />
    <div className={styles.pageHeading}>
      <div><AppLink className={styles.backLink} href="/my-content"><MobileIcon name="back" />My Content</AppLink><h1>All content</h1><p>Every video saved to TorBox AirLock.</p></div>
      {manage && data?.items.length ? <div className={styles.headingActions}>
        {selected ? <button className={styles.secondaryButton} type="button" onClick={() => setSelected(null)}>Done</button>
          : <button className={styles.secondaryButton} type="button" onClick={() => { setStatus(""); setSelected([]); }}>Edit</button>}
      </div> : null}
    </div>
    {admin && data?.namesNeedMigration ? <p className={styles.notice} role="status">Renaming videos needs the database update. Ask the owner to run the My Content video names migration.</p> : null}
    {status ? <p className={styles.notice} role="status">{status}</p> : null}
    {error ? <div className={styles.errorPanel} role="alert">{error} <button className={styles.secondaryButton} type="button" onClick={reload}>Retry</button></div>
      : data === null ? <ListSkeleton label="Loading My Content…" rows={4} />
      : !data.items.length ? <div className={styles.empty}><h2>No videos saved yet</h2><p>No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.</p></div>
      : <ul className={styles.grid} data-selecting={selected ? "" : undefined}>{data.items.map((item) => <li key={item.id}>
        <VideoCard item={item} progress={data.progress[item.id]} from="/my-content/all"
          select={selected ? { selected: selected.includes(item.id), onToggle: () => toggle(item.id) } : undefined}
          actions={manage ? <>
            {data.namesAvailable ? <CornerButton icon="pencil" label={`Rename ${item.title}`} onClick={() => setRenaming(item)} /> : null}
            <CornerButton icon="plus" label={`Add ${item.title} to a collection`} onClick={() => setPicking([item.id])} />
          </> : undefined} />
      </li>)}</ul>}
    {selected ? <div className={styles.selectionBar} role="region" aria-label="Selected videos">
      <span>{selected.length === 1 ? "1 selected" : `${selected.length} selected`}</span>
      <button className={styles.primaryButton} type="button" disabled={!selected.length} onClick={() => setPicking(selected)}>Add to collection</button>
      <button className={styles.secondaryButton} type="button" onClick={() => setSelected(null)}>Cancel</button>
    </div> : null}
    {manage && data ? <CollectionPicker ids={picking} collections={data.collections} onClose={() => setPicking(null)} onChanged={reload}
      onAdded={(summary) => { setStatus(summary); setSelected(null); }} /> : null}
    {admin ? <RenameDialog item={renaming} onClose={() => setRenaming(null)} onSaved={reload} /> : null}
  </main>;
}
