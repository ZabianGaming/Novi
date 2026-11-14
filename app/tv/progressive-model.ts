import type { BrowseItem, BrowseRail } from "./browse-model";
export type BrowseView="home"|"movie"|"series"|"watchlist";
export type BrowseSection="continue"|"watchlist"|"discovery"|"artwork";
export interface BrowseSectionData {
  section:BrowseSection; rails?:BrowseRail[]; featured?:BrowseItem[];
  grid?:{items:BrowseItem[];offset:number;total:number};
  artwork?:{key:string;src:string}|null;notice?:string;
}
