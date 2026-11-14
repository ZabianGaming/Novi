import { notFound } from "next/navigation";
import { NoviPlayer } from "../../../player";
import { resolveWatchPlayback, WebContentNotFoundError } from "@/modules/playback/watch-props";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { loadMyContentProgress } from "@/modules/my-content/library";
import { resumePosition } from "@/modules/my-content/progress";

/** Personal videos saved to TorBox AirLock as web downloads. */
export default async function WebWatchPage({ params, searchParams }: { params: Promise<{ webId: string; fileId: string }>; searchParams?: Promise<{ resume?: string }> }) {
  const { webId, fileId } = await params;
  const startOver = (await searchParams)?.resume === "0";
  if (!/^\d{1,15}$/.test(webId) || !/^\d{1,15}$/.test(fileId)) notFound();
  const href = `/watch/web/${webId}/${fileId}`;
  let playback: Awaited<ReturnType<typeof resolveWatchPlayback>>;
  try { playback = await resolveWatchPlayback(href); }
  catch (error) { if (error instanceof WebContentNotFoundError) notFound(); throw error; }
  // Pick up where this person left off, unless they chose Start over or finished it.
  const user = startOver ? null : await getNoviUser();
  const saved = user ? (await loadMyContentProgress(user.id)).progress[`web:${webId}:${fileId}`] : undefined;
  return <NoviPlayer {...playback} resumeFromStart={startOver} resumePositionSeconds={startOver ? 0 : resumePosition(saved)} playbackHref={href} />;
}
