import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { PlaylistLibrary } from "./playlist-library";

export const dynamic = "force-dynamic";
export default async function PlaylistsPage({ searchParams }: { searchParams: Promise<{ playlist?: string }> }) {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fplaylists");
  const params = await searchParams;
  return <PlaylistLibrary initialSelectedId={typeof params.playlist === "string" ? params.playlist : null} account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
