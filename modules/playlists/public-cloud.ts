import type { SupabaseClient } from "@supabase/supabase-js";
import { checked, clientFor, cloudGetPlaylist, PersonalDataError } from "../accounts/personal-data-cloud";
import type { PlaylistInput, PlaylistItem, PlaylistSummary } from "./store";

export async function cloudSetPublic(userId:string,id:string,value:boolean) {
  const client=await clientFor(userId);
  const row=checked(await client.from("novi_playlists").update({is_public:value,updated_at:new Date().toISOString()}).eq("id",id).eq("user_id",userId).select("id").maybeSingle());
  if (!row) throw new PersonalDataError(404,"Playlist not found.");
  return (await cloudGetPlaylist(userId,id)).playlist;
}
export async function cloudPublicPlaylists(userId:string, client?:SupabaseClient):Promise<PlaylistSummary[]> {
  client ??= await clientFor(userId);
  return checked(await client.rpc("novi_public_playlists")) || [];
}
export async function cloudPublicPlaylist(userId:string,id:string,client?:SupabaseClient):Promise<{playlist:PlaylistSummary;items:PlaylistItem[]}> {
  client ??= await clientFor(userId);
  const rows=checked(await client.rpc("novi_public_playlists",{p_id:id})) as Array<PlaylistSummary & {items:PlaylistItem[]}>;
  if (!rows?.length) throw new PersonalDataError(404,"Public playlist not found.");
  const {items,...playlist}=rows[0]; return {playlist,items};
}
export async function cloudImportPlaylist(userId:string,items:PlaylistInput[],targetId?:string,name?:string|null) {
  const client=await clientFor(userId);
  const result=checked(await client.rpc("novi_import_playlist",{p_items:items,p_target_id:targetId??null,p_name:name??null})) as {id:string;addedCount:number}|null;
  if (!result) throw new PersonalDataError(404,"Destination playlist not found.");
  return {playlist:(await cloudGetPlaylist(userId,result.id)).playlist,addedCount:result.addedCount};
}
