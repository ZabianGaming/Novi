import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { savedVersionsGet, savedVersionsPost, savedVersionsResponse } from "../modules/acquisition/saved-versions-api.ts";
import { readTitleLinksBody, titleLinkDependencies, titleLinksGet, titleLinksPost, titleLinksResponse } from "../modules/acquisition/title-links-api.ts";
import { parseTitleReference, resolveTitle } from "./torrent-curation-cleanup.mjs";
import { TvdbClient, TvdbError } from "../modules/tvdb/client.ts";

// Serves Novi's Saved versions API on loopback for the desktop app, which
// forwards same-origin /api requests here. Indexer searches therefore leave
// from this computer instead of the hosted Worker.
export const TOKEN_HEADER = "x-novi-curation-token";
const MAX_BODY = 256 * 1024;
const problem = (status, detail) => Response.json({ detail }, { status, headers: { "cache-control": "private, no-store" } });

async function tvdbSearch(url) {
  const query = url.searchParams.get("query")?.trim() ?? "";
  const type = url.searchParams.get("type");
  if (query.length < 2 || query.length > 120) return problem(400, "Search queries must contain between 2 and 120 characters.");
  const tvdb = new TvdbClient();
  // Reaches titles the catalog search hides, such as one TheTVDB still lists as announced.
  if (parseTitleReference(query)) {
    const title = await resolveTitle(tvdb, query, type === "series" ? "series" : "movie");
    if (!title.error && (!type || type === "all" || title.mediaType === type)) return Response.json({ data: [await tvdb.getTitle(title.mediaType, title.tvdbId)], nextOffset: null });
  }
  const page = await tvdb.findTitlesPage(query, type === "movie" || type === "series" ? type : "all", "relevance", 0);
  return Response.json(page);
}

async function tvdbTitle(url) {
  const mediaType = url.searchParams.get("mediaType"), tvdbId = Number(url.searchParams.get("tvdbId"));
  if ((mediaType !== "series" && mediaType !== "movie") || !Number.isSafeInteger(tvdbId) || tvdbId < 1) return problem(400, "A valid TVDB title identity is required.");
  return Response.json({ data: await new TvdbClient().getTitle(mediaType, tvdbId) });
}

/** Routes one request. Exported for tests; the token check happens in the server. */
export async function handleCurationRequest(request) {
  const url = new URL(request.url);
  const method = request.method;
  try {
    switch (url.pathname) {
      case "/api/v1/admin/saved-versions":
        if (method === "GET") return savedVersionsResponse(() => savedVersionsGet(url));
        if (method === "POST") return savedVersionsResponse(() => savedVersionsPost(request));
        break;
      case "/api/v1/admin/saved-titles":
        if (method === "GET") return titleLinksResponse(async () => titleLinksGet(url, await titleLinkDependencies()));
        if (method === "POST") return titleLinksResponse(async () => titleLinksPost(await readTitleLinksBody(request), await titleLinkDependencies()));
        break;
      case "/api/v1/metadata/tvdb/search":
        if (method === "GET") return await tvdbSearch(url);
        break;
      case "/api/v1/metadata/tvdb/title":
        if (method === "GET") return await tvdbTitle(url);
        break;
      default:
        return problem(404, "This local service only handles Saved versions.");
    }
    return problem(405, "This method is not supported.");
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.message);
    return problem(502, "TheTVDB is currently unavailable.");
  }
}

function authorized(header, token) {
  const given = Buffer.from(typeof header === "string" ? header : "");
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(incoming) {
  const chunks = [];
  let size = 0;
  for await (const chunk of incoming) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request too large."), { status: 413 });
    chunks.push(chunk);
  }
  return size ? Buffer.concat(chunks) : undefined;
}

/** Starts the loopback service. Resolves once it is listening. */
export async function startCurationServer({ token = randomBytes(32).toString("hex"), log = message => console.error(message) } = {}) {
  const server = createServer(async (incoming, outgoing) => {
    const send = async response => {
      const body = Buffer.from(await response.arrayBuffer());
      outgoing.writeHead(response.status, {
        "content-type": response.headers.get("content-type") ?? "application/json",
        "cache-control": "private, no-store", "content-length": body.length, connection: "close",
      });
      outgoing.end(body);
    };
    try {
      if (!authorized(incoming.headers[TOKEN_HEADER], token)) return await send(problem(401, "Unauthorized."));
      const method = incoming.method ?? "GET";
      const body = method === "GET" || method === "HEAD" ? undefined : await readBody(incoming);
      const request = new Request(new URL(incoming.url ?? "/", "http://127.0.0.1"), {
        method, body, headers: { "content-type": incoming.headers["content-type"] ?? "application/json" },
      });
      const started = Date.now();
      const response = await handleCurationRequest(request);
      if (response.status >= 400 || request.url.includes("mode=search") || method !== "GET") {
        log(`[${new Date().toLocaleTimeString()}] ${method} ${new URL(request.url).pathname.replace("/api/v1/", "")} ${response.status} (${Date.now() - started} ms)`);
      }
      await send(response);
    } catch (error) {
      await send(problem(error?.status === 413 ? 413 : 500, error?.status === 413 ? "This request is too large." : "The local service failed. See the activity log."));
      if (error?.status !== 413) log(error instanceof Error ? error.message : String(error));
    }
  });
  server.keepAliveTimeout = 1000;
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return { server, token, port: server.address().port };
}
