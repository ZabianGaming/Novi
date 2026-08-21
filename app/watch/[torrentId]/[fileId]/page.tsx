/* eslint-disable @next/next/no-html-link-for-pages */
import { notFound } from "next/navigation";
import styles from "../../watch.module.css";

export default async function WatchPage({ params }: { params: Promise<{ torrentId: string; fileId: string }> }) {
  const { torrentId, fileId } = await params;
  if (!/^\d+$/.test(torrentId) || !/^\d+$/.test(fileId)) notFound();
  return <main className={styles.page}><header><a className={styles.brand} href="/">NOVI</a><a href="/">‹ Back to browse</a></header><section className={styles.player}><video controls autoPlay playsInline src={`/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`}><track kind="captions" srcLang="en" label="Captions" /></video><div><span>Streaming privately through Novi</span><a href="/settings#torbox">Open TorBox queue</a></div></section></main>;
}
