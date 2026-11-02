import type { BrowseItem, BrowseRail } from "./browse-model";
export type BrowseView="home"|"movie"|"series"|"watchlist";
export type BrowseSection="continue"|"watchlist"|"discovery"|"artwork";
export interface BrowseSectionData {
  section:BrowseSection; rails?:BrowseRail[]; featured?:BrowseItem[];
  grid?:{items:BrowseItem[];offset:number;total:number};
  artwork?:{key:string;src:string}|null;notice?:string;
}
export function browseSections(view:BrowseView):BrowseSection[]{return view==="watchlist"?["watchlist"]:["continue","watchlist","discovery"];}
export function initialRails(view:BrowseView):BrowseRail[]{return view==="watchlist"?[]:[{id:"continue",title:"Continue Watching",items:[]},{id:"trending",title:view==="movie"?"Trending movies":view==="series"?"Trending shows":"Trending",items:[]},{id:"watchlist",title:"Your Watchlist",items:[]},{id:"releases",title:"New releases",items:[]}];}
