import { getNoviUser } from "@/modules/accounts/supabase-server";
import { loadTvBrowseSection } from "@/app/tv/home-data";
import { boundedPage } from "@/app/tv/interface-model";
import type { BrowseSection, BrowseView } from "@/app/tv/progressive-model";
const headers={"cache-control":"private, no-store"};
export async function GET(request:Request){
  const user=await getNoviUser();if(!user)return Response.json({detail:"Sign in to load TV titles."},{status:401,headers});
  const params=new URL(request.url).searchParams;
  if(params.has("expectedUserId")&&params.get("expectedUserId")!==user.id)return Response.json({detail:"The signed-in account changed."},{status:409,headers});
  const view=params.get("view")||"home",section=params.get("section");
  if(!["home","movie","series","watchlist"].includes(view)||!section||!["continue","watchlist","discovery","artwork"].includes(section)||view==="watchlist"&&section!=="watchlist")return Response.json({detail:"Unknown TV section."},{status:400,headers});
  const mediaType=params.get("mediaType"),id=params.get("tvdbId"),tvdbId=id&&/^\d{1,10}$/.test(id)?Number(id):0;
  if(section==="artwork"&&((mediaType!=="movie"&&mediaType!=="series")||!Number.isSafeInteger(tvdbId)||tvdbId<=0))return Response.json({detail:"Choose a valid title."},{status:400,headers});
  try{const data=await loadTvBrowseSection(user.id,view as BrowseView,section as BrowseSection,{offset:boundedPage(params.get("offset"),6000),mediaType:mediaType==="movie"||mediaType==="series"?mediaType:undefined,tvdbId});return Response.json({userId:user.id,...data},{headers});}
  catch{return Response.json({detail:"This TV section could not be loaded."},{status:503,headers});}
}
