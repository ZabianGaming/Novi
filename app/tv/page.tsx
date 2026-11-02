import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvdbClient, type CatalogItem } from "@/modules/tvdb/client";
import { TvShell } from "./interface-shell";
import { TvProgressiveBrowse } from "./progressive-browse";
import { TvSettingsScreen } from "./interface-settings";
import { boundedPage, tvView } from "./interface-model";
import { TvSearchScreen } from "./search-screen";

export const dynamic = "force-dynamic";
export default async function TvHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Ftv");
  const parameters = await searchParams, view = tvView(parameters.view), client = new TvdbClient();
  if (view === "settings") return <TvShell active={view}><TvSettingsScreen owner={user.id} displayName={user.displayName}/></TvShell>;
  if (view === "search") {
    const query = typeof parameters.q === "string" ? parameters.q.trim().slice(0, 120) : "", offset = boundedPage(parameters.offset);
    let items: CatalogItem[] = [], next: number | null = null, error = "";
    if (query.length >= 2) { try { const page = await client.findTitlesPage(query, "all", "relevance", offset); items = page.data; next = page.nextOffset !== null && page.nextOffset <= 420 ? page.nextOffset : null; } catch { error = "Search is unavailable. Try again shortly."; } }
    return <TvShell active={view}><TvSearchScreen owner={user.id} query={query} offset={offset} items={items} next={next} error={error}/></TvShell>;
  }
  return <TvShell active={view}><TvProgressiveBrowse key={`${user.id}:${view}:${parameters.offset||0}`} owner={user.id} view={view} offset={boundedPage(parameters.offset,6000)}/></TvShell>;
}
