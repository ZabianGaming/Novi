import * as acquisition from "@/app/api/v1/acquisition/watch/route";
import { POST as register } from "@/app/api/v1/devices/register/route";
import { POST as resume } from "@/app/api/v1/playback/resume/route";
import { POST as resolve } from "@/app/api/v1/playback/resolve/route";
import * as progress from "@/app/api/v1/playback/progress/route";
import { POST as delivery } from "@/app/api/v1/items/[itemId]/playback-info/route";
import * as session from "@/app/api/v1/playback/sessions/[id]/route";
import { POST as start } from "@/app/api/v1/playback/sessions/[id]/start/route";
import { GET as communityIntro } from "@/app/api/v1/playback/sessions/[id]/community-intro/route";
import { POST as renew } from "@/app/api/v1/playback/sessions/[id]/direct-url/route";
import { GET as captions, POST as anotherCaption } from "@/app/api/v1/subtitles/english/route";
import { POST as airlock } from "@/app/api/v1/library/airlock/route";
import { PUT as customProgress } from "@/app/api/v1/my-content/progress/route";
import { POST as reportErrors } from "@/app/api/v1/diagnostics/errors/route";

/** Only callable after standalone bearer authentication. Hosted routes retain their cookie entry points. */
export async function standalonePlayer(request: Request, query: URLSearchParams, headers: Record<string, string>) {
  const action = query.get("op");
  const write = request.method === "POST";
  const id = query.get("id") || "";
  const url = new URL(request.url);
  const forwarded = new URLSearchParams(query);
  for (const key of ["section", "op", "id"]) forwarded.delete(key);
  url.search = forwarded.toString();
  const context = { params: Promise.resolve({ id }) };
  const sessionId = /^session_[a-f0-9]{32}$/.test(id);
  const itemId = /^item_(?:movie_tvdb_\d+|series_tvdb_\d+_s\d+_e\d+|custom_web_\d+_\d+)$/.test(id);
  let run: ((input: Request) => Promise<Response>) | undefined;
  let method = request.method;

  if (action === "register" && write) run = register;
  if (action === "airlock" && write) run = airlock;
  if (action === "acquire") run = write ? acquisition.POST : acquisition.GET;
  if (action === "resume" && write) run = resume;
  if (action === "resolve" && write) run = resolve;
  if (action === "delivery" && write && itemId) run = input => delivery(input, { params: Promise.resolve({ itemId: id }) });
  if (action === "progress") {
    run = write ? progress.PUT : progress.GET;
    if (write) method = "PUT";
  }
  if (action === "custom-progress" && write) { run = customProgress; method = "PUT"; }
  if (action === "errors" && write) run = reportErrors;
  // POST is "Try another subtitle"; the body is ignored and the file is named by the query.
  if (action === "captions") run = write ? anotherCaption : captions;
  if (action === "community-intro" && request.method === "GET" && sessionId) run = input => communityIntro(input, context);
  if (write && sessionId) {
    if (action === "start") run = input => start(input, context);
    if (action === "renew") run = input => renew(input, context);
    if (action === "heartbeat") { run = input => session.PUT(input, context); method = "PUT"; }
    if (action === "stop") { run = input => session.DELETE(input, context); method = "DELETE"; }
  }
  if (!run) return Response.json({ detail: "Unknown player operation." }, { status: 400, headers });

  const body = write && method !== "DELETE" ? await request.text() : undefined;
  if (body && body.length > 16000) return Response.json({ detail: "Player request is too large." }, { status: 413, headers });
  const response = await run(new Request(url, { method, body, signal: request.signal,
    headers: body ? { "Content-Type": "application/json" } : undefined }));
  if (action === "captions" && response.ok) return Response.json({ vtt: await response.text(), id: response.headers.get("x-novi-subtitle-id"), source: response.headers.get("x-novi-subtitle-source"), release: response.headers.get("x-novi-subtitle-release") || "" }, { headers });
  const outputHeaders = new Headers(headers);
  for (const name of ["content-type", "retry-after"]) {
    const value = response.headers.get(name);
    if (value) outputHeaders.set(name, value);
  }
  return new Response(response.body, { status: response.status, headers: outputHeaders });
}
