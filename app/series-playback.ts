import type { ActionTitle, EpisodeActionTarget } from "./acquisition-client";
import type { PlaybackHistoryItem } from "./playback-history";
import { isUpcomingRelease } from "../modules/tvdb/release.ts";
import { resumablePlayback } from "../modules/playback/progress-policy.ts";
import { progressKey } from "../modules/playback/progress-record.ts";

/** Shared by title details and explicit TV-feature playback. Never uses a cached target. */
export function selectSeriesPlayback(title:ActionTitle,episodes:EpisodeActionTarget[],history:PlaybackHistoryItem[],stored:(episode:EpisodeActionTarget)=>boolean=()=>false){
  if(title.mediaType!=="series"||!episodes.length)return null;
  const key=(episode:EpisodeActionTarget)=>progressKey("series",title.tvdbId,episode.seasonNumber,episode.episodeNumber);
  const ordered=[...episodes].sort((a,b)=>(a.seasonNumber===0?Infinity:a.seasonNumber)-(b.seasonNumber===0?Infinity:b.seasonNumber)||a.episodeNumber-b.episodeNumber).filter(episode=>!(isUpcomingRelease(episode)||!episode.releaseDate&&isUpcomingRelease(title))||stored(episode));
  if(!ordered.length)return null;
  const eligible=new Set(ordered.map(key));
  const progress=history.filter(item=>item.mediaType==="series"&&item.tvdbId===title.tvdbId&&eligible.has(item.key)&&resumablePlayback(item)).sort((a,b)=>Date.parse(b.watchedAt)-Date.parse(a.watchedAt))[0];
  if(progress)return {target:ordered.find(episode=>key(episode)===progress.key)!,href:progress.playbackHref,label:`Resume S${progress.seasonNumber} E${progress.episodeNumber}`};
  const next=ordered.find(episode=>!history.find(item=>item.key===key(episode))?.completed)||ordered[0];
  const watched=history.some(item=>item.mediaType==="series"&&item.tvdbId===title.tvdbId&&item.completed);
  return {target:next,href:null,label:`${watched?"Watch next":"Start series"} · S${next.seasonNumber} E${next.episodeNumber}`};
}
