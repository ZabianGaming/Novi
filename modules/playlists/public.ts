import collections from "./starter-collections.json" with {type:"json"};
import banners from "./starter-banners.json" with {type:"json"};
import { starterSeriesCollections } from "./starter-series-collections.ts";
import { getCommunityPlaylist, getPlaylist, importPlaylistItems, listCommunityPlaylists, PlaylistError, validateIdentity, type PlaylistItem, type PlaylistSummary, type PublicPlaylistKind } from "./store.ts";

const stamp="2026-10-16T00:00:00.000Z";
function starterSummary(row: {id:string;name:string;description:string;items:readonly unknown[]}, publicKind: "movie" | "series", bannerUrl?:string):PlaylistSummary {
  return {id:row.id,name:row.name,description:row.description,bannerUrl,itemCount:row.items.length,containsItem:false,isPublic:true,curated:true,publicKind,createdAt:stamp,updatedAt:stamp};
}
function movieSummary(row:(typeof collections)[number]) {
  return starterSummary(row, "movie", (banners as Record<string,{imageUrl:string}>)[row.id]?.imageUrl);
}
export async function browsePublicPlaylists(userId:string, list = listCommunityPlaylists, kind?: PublicPlaylistKind): Promise<PlaylistSummary[]> {
  if (!userId) throw new PlaylistError(401,"Sign in to browse public playlists.");
  const movies = !kind || kind === "movie" ? collections.map(movieSummary) : [];
  const series = !kind || kind === "series" ? starterSeriesCollections.map(row => starterSummary(row, "series", row.bannerUrl))
    .sort((a, b) => a.name.localeCompare(b.name, "en")) : [];
  const community = !kind || kind === "community" ? await list(userId) : [];
  return [...movies, ...series, ...community.map(playlist => ({ ...playlist, publicKind: "community" as const }))];
}
export async function readPublicPlaylist(userId:string,id:string, read = getCommunityPlaylist):Promise<{playlist:PlaylistSummary;items:PlaylistItem[]}> {
  if (!userId) throw new PlaylistError(401,"Sign in to browse public playlists.");
  const row=collections.find(row=>row.id===id);
  if (row) return {playlist:movieSummary(row),items:row.items.map(item=>({...item,mediaType:"movie",overview:null,addedAt:stamp}))};
  const series = starterSeriesCollections.find(collection => collection.id === id);
  if (series) return {playlist:starterSummary(series, "series", series.bannerUrl),items:series.items.map(item=>({...item,mediaType:"series",addedAt:stamp}))};
  const result = await read(userId,id);
  return { ...result, playlist: { ...result.playlist, publicKind: "community" } };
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
