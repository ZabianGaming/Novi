import { getNoviUser } from "@/modules/accounts/supabase-server";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { saveViewingTimeZone, saveWatchTime, validTimelineDate, validTimeZone, validWatchContribution, watchTimeTotals } from "@/modules/playback/watch-time";
import { readJson } from "@/modules/http/problem";

const headers = { "cache-control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function problem(status: number, detail: string) { return Response.json({ status, detail }, { status, headers }); }
export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401,"Sign in to load watch time.");
  const query = new URL(request.url).searchParams;
  if (query.get("expectedUserId") !== user.id) return problem(409,"The signed-in account changed.");
  const from = query.get("from"), to = query.get("to"), key = query.get("key"), viewingId = query.get("viewingId");
  if ([...query.keys()].some(key=>!["expectedUserId","from","to","key","viewingId"].includes(key))
    || !validTimelineDate(from) || !validTimelineDate(to) || to<from || Date.parse(to)-Date.parse(from)>365*86400000
    || key !== null && !/^(movie:\d+|series:\d+:s\d+:e\d+|book:OL\d+W)$/.test(key) || viewingId !== null && !uuid.test(viewingId)) return problem(400,"Use valid dates spanning at most 366 days and a valid title/viewing filter.");
  try { return Response.json(await watchTimeTotals(user.id,from,to,key,viewingId),{headers}); }
  catch(error) { return personalDataProblem(error,"Watch-time error"); }
}
async function write(request: Request, preference: boolean) {
  const user = await getNoviUser(); if (!user) return problem(401,"Sign in to save watch time.");
  if (Number(request.headers.get("content-length"))>524288) return problem(413,"The watch-time batch is too large.");
  const parsed = await readJson(request, () => problem(400,"A valid request is required.")); if (parsed instanceof Response) return parsed;
  if (!parsed || typeof parsed!=="object" || Array.isArray(parsed)) return problem(400,"A valid request is required.");
  const value = parsed as Record<string,unknown>;
  if (value.expectedUserId!==user.id) return problem(409,"Keep watch time with its original account.");
  try {
    if (preference) {
      if (Object.keys(value).length!==2 || !validTimeZone(value.timeZone)) return problem(400,"Use a valid IANA time zone.");
      await saveViewingTimeZone(user.id,value.timeZone); return Response.json({userId:user.id,timeZone:value.timeZone},{headers});
    }
    if (Object.keys(value).length!==2 || !Array.isArray(value.items) || value.items.length>100 || JSON.stringify(value).length>524288 || !value.items.every(validWatchContribution)) return problem(400,"The watch-time batch contains an invalid contribution.");
    await saveWatchTime(user.id,value.items); return Response.json({saved:value.items.length},{headers});
  } catch(error) { return personalDataProblem(error,"Watch-time error"); }
}
export async function POST(request: Request) { return write(request,false); }
export async function PUT(request: Request) { return write(request,true); }
