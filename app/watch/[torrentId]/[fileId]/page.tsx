import { notFound } from "next/navigation";
import { NoviPlayer } from "../../player";
import { resolveWatchPlayback } from "@/modules/playback/watch-props";

export default async function WatchPage({ params, searchParams }: { params: Promise<{ torrentId: string; fileId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { torrentId, fileId } = await params;
  if (!/^\d+$/.test(torrentId) || !/^\d+$/.test(fileId)) notFound();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") query.set(key, value);
  const href = `/watch/${torrentId}/${fileId}?${query}`;
  return <NoviPlayer {...await resolveWatchPlayback(href)} playbackHref={href} />;
}
