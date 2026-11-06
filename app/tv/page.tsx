import { redirect } from "next/navigation";
import { hostedTvHref } from "./hosted-document";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export default async function TvHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const destination = hostedTvHref(await searchParams);
  if (!await getNoviUser()) redirect("/login?returnTo=" + encodeURIComponent(destination));
  redirect(destination);
}
