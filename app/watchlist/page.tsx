import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { WatchlistView } from "./watchlist-view";
export const dynamic = "force-dynamic";
export default async function WatchlistPage() {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fwatchlist");
  return <WatchlistView account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
