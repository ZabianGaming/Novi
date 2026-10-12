import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { WatchHistoryView } from "./watch-history-view";
export const dynamic = "force-dynamic";
export default async function WatchHistoryPage() { const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Faccount%2Fhistory"); return <WatchHistoryView account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />; }
