import type { BrowseItem } from "./browse-model";
import { browseSections, type BrowseSection, type BrowseSectionData, type BrowseView } from "./progressive-model.ts";

/** One initial pass, independent retries and one optional first-title backdrop. No polling. */
export function createTvBrowseLoader({owner,view,offset=0,request=fetch,onLoading,onData,onError,onAccountChanged,timeoutMs=20000}:{owner:string;view:BrowseView;offset?:number;request?:typeof fetch;onLoading(section:BrowseSection):void;onData(data:BrowseSectionData):void;onError(section:BrowseSection):void;onAccountChanged(status:number):void;timeoutMs?:number}){
  let alive=true,artworkStarted=false,started=false;
  const active=new Map<BrowseSection,{controller:AbortController;timer:ReturnType<typeof setTimeout>}>();
  function dispose(){alive=false;for(const entry of active.values()){clearTimeout(entry.timer);entry.controller.abort();}active.clear();}
  function load(section:BrowseSection,item?:BrowseItem){
    if(!alive||active.has(section))return;
    const controller=new AbortController();
    const current=()=>alive&&active.get(section)?.controller===controller;
    const finish=()=>{const entry=active.get(section);if(entry){clearTimeout(entry.timer);active.delete(section);}};
    const fail=()=>{if(!current())return;finish();controller.abort();onError(section);};
    const timer=setTimeout(fail,timeoutMs);active.set(section,{controller,timer});onLoading(section);
    const params=new URLSearchParams({view,section,expectedUserId:owner,...(view==="watchlist"?{offset:String(offset)}:{}),...(item?{mediaType:item.mediaType,tvdbId:String(item.tvdbId)}:{})});
    void (async()=>{
      try{
        const response=await request(`/api/v1/tv/browse?${params}`,{cache:"no-store",signal:controller.signal});if(!current())return;
        if(response.status===401||response.status===409){dispose();onAccountChanged(response.status);return;}
        if(!response.ok){fail();return;}
        const data=await response.json() as BrowseSectionData&{userId:string};if(!current())return;
        if(!data||typeof data!=="object"||typeof data.userId!=="string"){fail();return;}
        if(data.userId!==owner){dispose();onAccountChanged(409);return;}
        if(data.featured&&!Array.isArray(data.featured)||data.section!==section||section!=="artwork"&&!Array.isArray(data.rails)&&!data.grid||data.rails&&!data.rails.every(rail=>rail&&Array.isArray(rail.items))||data.grid&&!Array.isArray(data.grid.items)){fail();return;}
        finish();onData(data);
        const first=data.grid?.items[0]||data.rails?.find(rail=>rail.items.length)?.items[0];
        if(first&&!artworkStarted&&view!=="watchlist"&&view!=="home"){artworkStarted=true;load("artwork",first);}
      }catch{fail();}
    })();
  }
  return {start(){if(started)return;started=true;browseSections(view).forEach(section=>load(section));},retry(section:BrowseSection){if(browseSections(view).includes(section))load(section);},dispose};
}
