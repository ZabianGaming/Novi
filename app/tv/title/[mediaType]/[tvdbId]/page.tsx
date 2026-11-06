import { notFound, redirect } from "next/navigation";
import { hostedTvHref } from "../../../hosted-document";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export default async function TvTitle({ params, searchParams }: {
  params: Promise<{ mediaType: string; tvdbId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const title = await params;
  if ((title.mediaType !== "movie" && title.mediaType !== "series") || !/^[1-9]\d{0,11}$/.test(title.tvdbId)) notFound();
  const destination = hostedTvHref({ ...await searchParams, ...title });
  if (!await getNoviUser()) redirect("/login?returnTo=" + encodeURIComponent(destination));
  redirect(destination);
}
