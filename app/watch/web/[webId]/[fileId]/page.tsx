import { notFound } from "next/navigation";
import { NoviPlayer } from "../../../player";
import { resolveWatchPlayback, WebContentNotFoundError } from "@/modules/playback/watch-props";

/** Personal videos saved to TorBox AirLock as web downloads. */
export default async function WebWatchPage({ params }: { params: Promise<{ webId: string; fileId: string }> }) {
  const { webId, fileId } = await params;
  if (!/^\d{1,15}$/.test(webId) || !/^\d{1,15}$/.test(fileId)) notFound();
  const href = `/watch/web/${webId}/${fileId}`;
  let playback: Awaited<ReturnType<typeof resolveWatchPlayback>>;
  try { playback = await resolveWatchPlayback(href); }
  catch (error) { if (error instanceof WebContentNotFoundError) notFound(); throw error; }
  return <NoviPlayer {...playback} playbackHref={href} />;
}
