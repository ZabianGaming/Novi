export function searchHref(query:string,offset=0) {
  return `/tv?${new URLSearchParams({view:"search",q:query.trim().slice(0,120),...(offset>0?{offset:String(Math.min(420,Math.floor(offset)))}:{})})}`;
}
/** Full website destinations are explicit and bounded to the current origin. */
export const fullSiteDestinations = {account:"/account",join:"/join"} as const;
