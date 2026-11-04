import { featuredPicks } from "../featured-picks";
import { listWatchlist } from "@/modules/watchlist/store";
import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { readContinueDismissals } from "@/modules/playback/continue-store";
import { TvdbClient, type CatalogItem } from "@/modules/tvdb/client";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { rankTrending } from "@/modules/discovery/trending";
import { householdPlays } from "@/modules/discovery/household";
import { getRuntimeBindings } from "@/modules/runtime";
import { ensureNoviSchema } from "@/modules/persistence";
import { resolveContinueWatching, watchlistCatalogItem } from "../home-personal-rows";
import { browseKey, watchlistPage, type BrowseItem } from "./browse-model";
import { tvTitleHref } from "./interface-model";
import type { BrowseSection, BrowseSectionData, BrowseView } from "./progressive-model";

/** Called only after route authorization. Each section has independent dependencies. */
export async function loadTvBrowseSection(owner:string,view:BrowseView,section:BrowseSection,options:{splitDiscovery?:boolean;offset?:number;mediaType?:"movie"|"series";tvdbId?:number;personal?:{watchlist:()=>ReturnType<typeof listWatchlist>;progress:()=>ReturnType<typeof listPlaybackProgress>;dismissals:()=>ReturnType<typeof readContinueDismissals>}}={}):Promise<BrowseSectionData>{
  const client=new TvdbClient();
  const visible=(items:CatalogItem[])=>items.filter(item=>view==="home"||view==="watchlist"||item.mediaType===view).slice(0,12);
  const toBrowse=(item:CatalogItem):BrowseItem=>({...item,href:tvTitleHref(item)});
  if(section==="watchlist"){
    const items=(await (options.personal ? options.personal.watchlist() : listWatchlist(owner))).flatMap(watchlistCatalogItem).filter(item=>Number.isSafeInteger(item.tvdbId)&&item.tvdbId>0);
    if(view==="watchlist"){
      const offset=watchlistPage(items.length,options.offset||0);
      return {section,grid:{items:items.slice(offset,offset+30).map(toBrowse),offset,total:items.length}};
    }
    return {section,rails:[{id:"watchlist",title:"Your Watchlist",items:visible(items).map(toBrowse)}]};
  }
  if(section==="discovery"){
    if(!getTvdbConfiguration().configured)return {section,rails:[],notice:"Catalog setup is required on the server."};
    const [catalog,plays]=await Promise.all([client.discover(),householdPlays(getRuntimeBindings().DB)]);
    const rank = (type: BrowseView) => rankTrending(catalog.trendingPool.filter(item=>type==="home"||item.mediaType===type),{plays:plays.current,previousPlays:plays.previous});
    if (view === "home" && options.splitDiscovery) {
      return {section, rails: [
        {id:"movies", title:"Movies", items:visible(rank("movie")).map(toBrowse)},
        {id:"shows", title:"TV Shows", items:visible(rank("series")).map(toBrowse)},
        {id:"releases", title:"New releases", items:visible(catalog.newReleases).map(toBrowse)},
      ]};
    }
    const trending = rank(view);
    return {section,...(view==="home"?{featured:featuredPicks(trending,catalog.newReleases,new Date().toISOString().slice(0,10)).map(toBrowse)}:{}),rails:[{id:"trending",title:view==="movie"?"Trending movies":view==="series"?"Trending shows":"Trending",items:visible(trending).map(toBrowse)},{id:"releases",title:"New releases",items:visible(catalog.newReleases).map(toBrowse)}]};
  }
  if(section==="artwork"){
    if(!getTvdbConfiguration().configured||!options.mediaType||!options.tvdbId)return {section,artwork:null};
    const image=await client.getBackdrop(options.mediaType,options.tvdbId);
    return {section,artwork:image?{key:browseKey({mediaType:options.mediaType,tvdbId:options.tvdbId}),src:image.imageUrl}:null};
  }
  const [history,dismissals]=await Promise.all(options.personal ? [options.personal.progress(),options.personal.dismissals()] : [listPlaybackProgress(owner),readContinueDismissals(owner)]);
  const overviews=new Map<string,string>();
  const continuing=await resolveContinueWatching(history.filter(item=>view==="home"||item.mediaType===view),[],async(type,id)=>{const detail=await client.getTitle(type,id).catch(()=>null);if(detail?.overview)overviews.set(`${type}:${id}`,detail.overview);return detail;},loadStoredTvEpisodeKeys,dismissals);
  return {section,rails:[{id:"continue",title:"Continue Watching",items:continuing.slice(0,12).map(item=>({...item,overview:overviews.get(browseKey(item))||item.title.overview||null,href:tvTitleHref(item,item.target),play:{title:item.title,target:item.target,label:item.label}}))}]};
}

export async function loadStoredTvEpisodeKeys(id: number) {
  const database = getRuntimeBindings().DB;
  if (!database) return new Set<string>();
  try {
    await ensureNoviSchema(database);
    const { results } = await database.prepare("SELECT season_number AS seasonNumber,episode_number AS episodeNumber FROM media_assets WHERE tvdb_id=? AND media_type='series' AND state='stored'")
      .bind(id).all<{ seasonNumber: number | null; episodeNumber: number | null }>();
    return new Set(results.filter(row => row.seasonNumber !== null && row.episodeNumber !== null)
      .map(row => `${row.seasonNumber}:${row.episodeNumber}`));
  } catch {
    return new Set<string>();
  }
}
