// Position-free server fences. Reading a newer fence never relabels old progress.
const prefix=owner=>`novi:resume-fences:v1:${owner}`;
const mediaKey=item=>item?.key||item?.context?.key||(item?.bookId?`book:${item.bookId}`:item?.context?item.context.mediaType==="movie"?`movie:${item.context.tvdbId}`:`series:${item.context.tvdbId}:s${item.context.seasonNumber}:e${item.context.episodeNumber}`:null);
function metadataOnly(item){const result={...item};for(const key of ['positionSeconds','durationSeconds','totalPositionSeconds','chapterIndex','assetId','watchedAt','updatedAt','playbackHref','completed'])delete result[key];if(result.context)result.context=metadataOnly(result.context);return result;}
export function resumeGeneration(owner,key){try{return JSON.parse(localStorage.getItem(prefix(owner))||"{}")[key]?.generation||0;}catch{return 0;}}
export function resumeAllowed(owner,item,key=mediaKey(item)){return !key||(item?.resumeGeneration??item?.context?.resumeGeneration??0)>=resumeGeneration(owner,key);}
export function applyResumeFences(owner,states){
 if(!Array.isArray(states))return;
 let fences;try{fences=JSON.parse(localStorage.getItem(prefix(owner))||"{}");}catch{fences={};}
 for(const state of states)if(state&&typeof state.key==="string"&&Number.isSafeInteger(state.generation)&&state.generation>=(fences[state.key]?.generation||0))fences[state.key]={generation:state.generation,expiredAt:state.expiredAt};
 localStorage.setItem(prefix(owner),JSON.stringify(fences));
 const removals=[];
 for(let i=0;i<localStorage.length;i++){
  const key=localStorage.key(i);if(!key)continue;
  try{
   const raw=localStorage.getItem(key),value=JSON.parse(raw);
   if(key===`novi:watch-history:v2:${owner}`&&Array.isArray(value))localStorage.setItem(key,JSON.stringify(value.filter(item=>resumeAllowed(owner,item))));
   else if(key.startsWith(`novi:offline:${owner}:outbox:v2:`)||key.startsWith(`novi:listening-outbox:v1:${owner}:`)||key.startsWith(`novi:listening-cache:v1:${owner}:`)){if(value&&!resumeAllowed(owner,value))removals.push(key);}
   else if([`novi:offline:${owner}:known-progress:v2`,`novi:offline:${owner}:pending:v2`,`novi:offline:${owner}:library:v2`,`novi:offline:${owner}:files:v2`].includes(key)&&value&&typeof value==="object"){
    for(const [id,item] of Object.entries(value))if(item&&!resumeAllowed(owner,item,id.startsWith("movie:")||id.startsWith("series:")?id:mediaKey(item))){
     // Keep matching metadata but remove every cached resume-bearing field.
     if(key.includes(":files:")||key.includes(":library:")){const metadata=metadataOnly(item),next=resumeGeneration(owner,mediaKey(item)||id);value[id]={...metadata,resumeGeneration:next,...(metadata.context?{context:{...metadata.context,resumeGeneration:next}}:{})};}
     else delete value[id];
    }
    localStorage.setItem(key,JSON.stringify(value));
   }
  }catch{/* Device storage errors must not interrupt playback. */}
 }
 for(const key of removals)localStorage.removeItem(key);
 if(typeof window!=="undefined")window.dispatchEvent(new Event("novi:playback-history-changed"));
}
