import { deploymentMode } from "../deployment/profile.ts";
const UNSAFE=new Set(["POST","PUT","PATCH","DELETE"]);const buckets=new Map<string,{started:number;count:number}>();
export function requestGuard(request:{url:string;method:string;headers:Headers}){
  const url=new URL(request.url);const path=url.pathname;if(!path.startsWith("/api/"))return null;
  const host=request.headers.get("host")?.toLowerCase();if(host&&host!==url.host.toLowerCase())return problem(400,"invalid_host","The request host is not permitted.");
  // These operations use only a random device secret, never cookie authority.
  // Packaged TV apps send an opaque origin: "null" on LG webOS, "file://" on Samsung Tizen.
  const packagedOrigin=request.headers.get("origin");
  const opaquePairing=(packagedOrigin==="null"||packagedOrigin==="file://")&&/^\/api\/v1\/auth\/tv-pairing\/(?:start|status|cancel|redeem|ack)$/.test(path)&&request.method==="POST";
  const authorization=request.headers.get("authorization");if(UNSAFE.has(request.method)&&!authorization){const fetchSite=request.headers.get("sec-fetch-site");if(fetchSite==="cross-site"&&!opaquePairing)return problem(403,"cross_site_request_blocked","Cross-site mutations are not permitted.");const origin=request.headers.get("origin");if(origin&&!allowedOrigin(origin,url.origin)&&!opaquePairing)return problem(403,"origin_not_permitted","The request origin is not permitted.");}
  if(process.env.NOVI_AUTH_DISABLED_FOR_TESTS!=="1"||deploymentMode()==="cloud"){const limit=path==="/api/v1/auth/tv-pairing/status"?60:path.includes("/system/ping")?120:path.includes("/auth/")?20:path.includes("/playback/sessions")?120:path.includes("/admin/")?60:300;const peer=request.headers.get("cf-connecting-ip")||`direct:${host||url.host}:${(request.headers.get("user-agent")||"unknown").slice(0,80)}`;const key=`${path.split("/").slice(0,6).join("/")}:${peer}`;const now=Date.now();const bucket=buckets.get(key);if(!bucket||now-bucket.started>=60_000)buckets.set(key,{started:now,count:1});else if(++bucket.count>limit)return new Response(JSON.stringify({type:"https://novi.local/problems/rate-limited",title:"Rate limited",status:429,detail:"Too many requests. Try again shortly."}),{status:429,headers:{"content-type":"application/problem+json","retry-after":"60","cache-control":"no-store"}})}
  return null;
}
function allowedOrigin(value:string,currentOrigin:string){try{const origin=new URL(value).origin;const configured=[process.env.NOVI_PUBLIC_URL,...(process.env.NOVI_LAN_URLS||"").split(",")].filter(Boolean).map(item=>{try{return new URL(item!).origin}catch{return ""}});return origin===currentOrigin||configured.includes(origin)}catch{return false}}
function problem(status:number,code:string,detail:string){return Response.json({type:`https://novi.local/problems/${code}`,title:"Request rejected",status,detail},{status,headers:{"content-type":"application/problem+json","cache-control":"no-store"}})}
