import type { BrowseItem, BrowseRail } from "./browse-model";
import type { BrowseSection, BrowseSectionData } from "./progressive-model";
const artKey="novi:tv-home-art:v1";
const key="novi:tv-home-snapshot:v1",ttl=4*60*60*1000;
type StoragePort=Pick<Storage,"getItem"|"setItem"|"removeItem">;
type Snapshot={owner:string;at:number;sections:Partial<Record<BrowseSection,{at:number;data:BrowseSectionData}>>};
function item(raw:unknown):BrowseItem|null{
  if(!raw||typeof raw!=="object")return null;const value=raw as BrowseItem;
  if(!["movie","series"].includes(value.mediaType)||!Number.isSafeInteger(value.tvdbId)||value.tvdbId<=0||typeof value.name!=="string")return null;
  // Cache presentation only. Never persist player contexts, episode targets or stream URLs.
  return {mediaType:value.mediaType,tvdbId:value.tvdbId,name:value.name.slice(0,300),year:typeof value.year==="string"?value.year.slice(0,20):null,imageUrl:typeof value.imageUrl==="string"&&/^(https?:\/\/|\/[^/])/.test(value.imageUrl)?value.imageUrl.slice(0,2000):null,overview:typeof value.overview==="string"?value.overview.slice(0,1000):null,detail:typeof value.detail==="string"?value.detail.slice(0,200):undefined,progress:typeof value.progress==="number"&&Number.isFinite(value.progress)?Math.max(0,Math.min(100,value.progress)):null,href:`/tv/title/${value.mediaType}/${value.tvdbId}`};
}
function clean(section:BrowseSectionData):BrowseSectionData|null{
  if(!["continue","watchlist","discovery"].includes(section?.section)||!Array.isArray(section.rails))return null;
  const rails:BrowseRail[]=section.rails.slice(0,4).flatMap(rail=>rail&&["continue","watchlist","trending","releases"].includes(rail.id)&&typeof rail.title==="string"&&Array.isArray(rail.items)?[{id:rail.id,title:rail.title.slice(0,100),items:rail.items.slice(0,12).map(item).filter((value):value is BrowseItem=>Boolean(value))}]:[]);
  return {section:section.section,rails,...(section.section==="discovery"?{featured:Array.isArray(section.featured)?section.featured.slice(0,8).map(item).filter((value):value is BrowseItem=>Boolean(value)):[]}:{})};
}
export function tvSessionStorage():StoragePort|null{try{return window.sessionStorage;}catch{return null;}}
export function clearTvHomeCache(storage:StoragePort|null){try{storage?.removeItem(key);storage?.removeItem(artKey);}catch{/* Optional cache. */}}
export function readTvHomeCache(storage:StoragePort|null,owner:string,now=Date.now()):Partial<Record<BrowseSection,BrowseSectionData>>{
  if(!storage)return {};
  try{
    const raw=storage.getItem(key);if(!raw)return {};if(raw.length>250000)throw new Error("Oversized snapshot");
    const value=JSON.parse(raw) as Snapshot;
    if(value?.owner!==owner||!Number.isFinite(value.at)||now-value.at>ttl||value.at>now||!value.sections)throw new Error("Expired snapshot");
    const sections:Partial<Record<BrowseSection,BrowseSectionData>>={};for(const id of ["continue","watchlist","discovery"] as const){const cached=value.sections[id];if(!cached||!Number.isFinite(cached.at)||now-cached.at>ttl||cached.at>now)continue;const data=clean(cached.data);if(data&&data.section===id)sections[id]=data;}return sections;
  }catch{clearTvHomeCache(storage);return {};}
}
export function saveTvHomeSection(storage:StoragePort|null,owner:string,data:BrowseSectionData,now=Date.now()){
  const section=clean(data);if(!section||!storage)return;
  try{const previous=readTvHomeCache(storage,owner,now),raw=storage.getItem(key),saved=raw?JSON.parse(raw) as Snapshot:null;const sections:Snapshot["sections"]={};for(const id of ["continue","watchlist","discovery"] as const)if(previous[id]&&saved?.sections[id])sections[id]=saved.sections[id];sections[data.section]={at:now,data:section};storage.setItem(key,JSON.stringify({owner,at:now,sections}));}catch{/* Quota or disabled storage must not affect browsing. */}
}
export const tvBrowseRefreshEvent="novi:tv-browse-refresh";
/** A mounted browse screen handles this without replacing the document/player. */
export function refreshTvBrowse(view:Window=window){return !view.dispatchEvent(new Event(tvBrowseRefreshEvent,{cancelable:true}));}

type ArtEntry={key:string;src:string|null;at:number};
function artEntries(storage:StoragePort|null,owner:string,now:number):ArtEntry[]{
  try{const raw=storage?.getItem(artKey);if(!raw||raw.length>30000)return [];const data=JSON.parse(raw);if(data.owner!==owner||!Array.isArray(data.entries))return [];return data.entries.slice(0,8).filter((entry:ArtEntry)=>entry&&/^(movie|series):[1-9]\d{0,11}$/.test(entry.key)&&(entry.src===null||typeof entry.src==='string'&&entry.src.length<=3000&&/^(https?:\/\/|\/[^/])/.test(entry.src))&&Number.isFinite(entry.at)&&entry.at<=now&&now-entry.at<=ttl);}catch{return [];}
}
export function readTvFeatureArt(storage:StoragePort|null,owner:string,now=Date.now()):Record<string,string|null>{return Object.fromEntries(artEntries(storage,owner,now).map(entry=>[entry.key,entry.src]));}
export function saveTvFeatureArt(storage:StoragePort|null,owner:string,id:string,src:string|null,now=Date.now()){
  try{const entries=[{key:id,src,at:now},...artEntries(storage,owner,now).filter(entry=>entry.key!==id)].slice(0,8);storage?.setItem(artKey,JSON.stringify({owner,entries}));}catch{/* Optional presentation cache. */}
}
