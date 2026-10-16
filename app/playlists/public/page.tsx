import {redirect} from "next/navigation";
import {getNoviUser} from "@/modules/accounts/supabase-server";
import {PlaylistLibrary} from "../playlist-library";
export const dynamic="force-dynamic";
export default async function PublicPlaylistsPage() {
  const user=await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fplaylists%2Fpublic");
  return <PlaylistLibrary publicBrowse account={{id:user.id,displayName:user.displayName,role:user.role,createdAt:""}}/>;
}
