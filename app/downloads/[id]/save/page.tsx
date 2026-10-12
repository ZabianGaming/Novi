import { verifyDownloadTicket } from "@/modules/downloads/ticket";
import { LocalLibraryClient } from "@/modules/library/client";
import styles from "../../downloads.module.css";
import { SaveLink } from "../../save-link";
export const dynamic = "force-dynamic";
export default async function SaveDownloadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ticket?: string }> }) {
  const { id } = await params; const { ticket = "" } = await searchParams;
  const grant = /^[a-f0-9-]{36}$/i.test(id) ? await verifyDownloadTicket(ticket, id) : null;
  if (!grant) return <main className={`${styles.page} ${styles.savePage}`}><h1>Download link expired</h1><p>Return to Downloads and open a new link.</p><a href="/downloads">Back to Downloads</a></main>;
  const job = await new LocalLibraryClient().downloadStatus(grant.owner, id).catch(() => null);
  if (job?.state === "ready") {
    return <main className={`${styles.page} ${styles.savePage}`}><h1>Save your download</h1><h2>{job.fileName}</h2><p className={styles.notice}>On iPhone, open this page in Safari and tap Download MP4. Confirm Safari’s download prompt, then check Safari’s Downloads and the Files app. The Home Screen app may not show native download prompts. This private link grants access to this file for one hour; do not share it with others.</p><SaveLink href={`/api/v1/downloads/${id}/file?ticket=${encodeURIComponent(ticket)}`} /><p><a href="/downloads">Back to Downloads</a></p></main>;
  }
  return <main className={`${styles.page} ${styles.savePage}`}><h1>Prepared file unavailable</h1><a href="/downloads">Return to Downloads and start again</a></main>;
}
