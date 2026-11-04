import collections from "./starter-collections.json" with {type:"json"};
import banners from "./starter-banners.json" with {type:"json"};
import { getCommunityPlaylist, getPlaylist, importPlaylistItems, listCommunityPlaylists, PlaylistError, validateIdentity, type PlaylistItem, type PlaylistSummary } from "./store.ts";

const stamp="2026-10-16T00:00:00.000Z";
function starterSummary(row:(typeof collections)[number]):PlaylistSummary {
  return {id:row.id,name:row.name,description:row.description,bannerUrl:(banners as Record<string,{imageUrl:string}>)[row.id]?.imageUrl,itemCount:row.items.length,containsItem:false,isPublic:true,curated:true,createdAt:stamp,updatedAt:stamp};
}
export async function browsePublicPlaylists(userId:string, list = listCommunityPlaylists) {
  return [...collections.map(starterSummary),...await list(userId)];
}
export async function readPublicPlaylist(userId:string,id:string, read = getCommunityPlaylist):Promise<{playlist:PlaylistSummary;items:PlaylistItem[]}> {
  if (!userId) throw new PlaylistError(401,"Sign in to browse public playlists.");
  const row=collections.find(row=>row.id===id);
  if (row) return {playlist:starterSummary(row),items:row.items.map(item=>({...item,mediaType:"movie",overview:null,addedAt:stamp}))};
  return read(userId,id);
}
export async function transferPlaylist(userId:string,sourceId:string,value:Record<string,unknown>) {
  if (value.source !== "public" && value.source !== "mine") throw new PlaylistError(400,"Choose a public or personal source playlist.");
  if (value.targetId !== undefined && (typeof value.targetId!=="string" || !/^playlist_[a-zA-Z0-9-]{1,64}$/.test(value.targetId))) throw new PlaylistError(400,"Choose a destination playlist.");
  const source=value.source === "public" ? await readPublicPlaylist(userId,sourceId) : await getPlaylist(userId,sourceId);
  let items=source.items;
  if (value.item !== undefined) {
    const identity=validateIdentity(value.item); items=items.filter(item=>item.mediaType===identity.mediaType && item.mediaId===identity.mediaId);
    if (!items.length) throw new PlaylistError(404,"That title is no longer in the source playlist.");
  }
  return importPlaylistItems(userId,items,value.targetId as string|undefined,value.name===undefined ? source.playlist.name : typeof value.name==="string" ? value.name : "");
}
