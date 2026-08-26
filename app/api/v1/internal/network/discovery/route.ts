import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { loadConnectionSettings } from "@/modules/network/connections";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request:Request){
  const {token}=getLocalLibraryConfiguration();if(!token||request.headers.get("authorization")!==`Bearer ${token}`)return Response.json({detail:"Worker token required."},{status:401});
  const settings=await loadConnectionSettings(getRuntimeBindings().DB);const preferred=settings.lanUrls[0]||settings.publicUrl||process.env.NOVI_APP_URL||"http://127.0.0.1:3000";const origin=new URL(preferred);
  return Response.json({enabled:settings.discoveryEnabled,serverId:settings.serverId,serverName:settings.serverName,port:Number(origin.port||(origin.protocol==="https:"?443:80)),secure:origin.protocol==="https:",revision:settings.revision},{headers:{"cache-control":"no-store"}});
}
