import { notFound } from "next/navigation";
import { NoviPlayer } from "../../player";
import { resolveWatchPlayback } from "@/modules/playback/watch-props";

export default async function LocalWatchPage({ params, searchParams }: { params: Promise<{ assetId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { assetId } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) notFound();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") query.set(key, value);
  const href = `/watch/local/${assetId}?${query}`;
  return <NoviPlayer {...await resolveWatchPlayback(href)} playbackHref={href} />;
}
