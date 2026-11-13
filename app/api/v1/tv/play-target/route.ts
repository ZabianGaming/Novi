import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvdbClient } from "@/modules/tvdb/client";
import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { getRuntimeBindings } from "@/modules/runtime";
import { ensureNoviSchema } from "@/modules/persistence";
import { isUpcomingRelease } from "@/modules/tvdb/release";
import { selectSeriesPlayback } from "@/app/series-playback";
import { tvActionTitle, tvEpisodeTarget } from "@/app/tv/title-model";
import { NO_STORE } from "@/modules/http/problem";
const headers = NO_STORE;
/** Read-only resolution after Play is pressed. Acquisition remains in the shared launcher. */
export async function POST(request:Request){
  const user=await getNoviUser();if(!user)return Response.json({detail:"Sign in to play this title."},{status:401,headers});
  const raw=await request.json().catch(()=>null) as {expectedUserId?:string;mediaType?:string;tvdbId?:number}|null;
  if(raw?.expectedUserId!==user.id)return Response.json({detail:"The signed-in account changed."},{status:409,headers});
  if(!raw||!['movie','series'].includes(raw.mediaType||'')||!Number.isSafeInteger(raw.tvdbId)||raw.tvdbId!<=0)return Response.json({detail:"Choose a valid title."},{status:400,headers});
  try{
    const [detail,history]=await Promise.all([new TvdbClient().getTitle(raw.mediaType as 'movie'|'series',raw.tvdbId!),listPlaybackProgress(user.id)]);
    const title=tvActionTitle(detail),database=getRuntimeBindings().DB,local=new Set<string>();
    if(database){await ensureNoviSchema(database);const rows=await database.prepare("SELECT season_number AS seasonNumber,episode_number AS episodeNumber FROM media_assets WHERE tvdb_id=? AND media_type=? AND state='stored'").bind(title.tvdbId,title.mediaType).all<{seasonNumber:number|null;episodeNumber:number|null}>();for(const row of rows.results)local.add(`${row.seasonNumber}:${row.episodeNumber}`);}
    if(title.mediaType==='movie'){
      if(isUpcomingRelease(title)&&!local.has('null:null'))return Response.json({detail:"This movie has not been released yet."},{status:422,headers});
      return Response.json({userId:user.id,title,target:{kind:'title'}},{headers});
    }
    const action=selectSeriesPlayback(title,detail.seasons.flatMap(season=>season.episodes.map(tvEpisodeTarget)),history,episode=>local.has(`${episode.seasonNumber}:${episode.episodeNumber}`));
    if(!action)return Response.json({detail:"No released episodes are available yet."},{status:422,headers});
    return Response.json({userId:user.id,title,target:action.target},{headers});
  }catch{return Response.json({detail:"Playback details could not be loaded. Try again."},{status:503,headers});}
}
