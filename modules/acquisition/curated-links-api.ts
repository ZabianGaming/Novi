import { curatedLinkDetails, CuratedLinkError, deleteCuratedLink, listCuratedLinks, refreshCuratedLink } from "./curated-link-dashboard.ts";
import { PLAYBACK_QUALITY_PROFILES } from "../profiles/playback-quality.ts";
import { NO_STORE } from "../http/problem.ts";

// Automatic pick request handling, shared by the hosted admin route and the
// local curation app. Callers authorize the request before calling these.
const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

export async function curatedLinksGet(url: URL) {
  const query = url.searchParams;
  const hash = query.get("group");
  if (hash !== null) {
    const offset = Number(query.get("offset") ?? 0);
    if (!validHash(hash) || !Number.isInteger(offset) || offset < 0 || offset > 10000) throw new CuratedLinkError("Invalid saved link.", 400);
    return curatedLinkDetails(hash, offset);
  }
  const page = Number(query.get("page") ?? 0);
  const type = query.get("type") ?? "all", sort = query.get("sort") ?? "newest";
  if (!Number.isInteger(page) || page < 0 || page > 10000 || !["all", "movie", "series"].includes(type)
    || !["newest", "oldest", "size-desc", "size-asc", "title"].includes(sort)) {
    throw new CuratedLinkError("Invalid list filter.", 400);
  }
  return listCuratedLinks(query.get("q")?.trim().slice(0, 150) ?? "", type, sort, page * 25);
}

export async function curatedLinksPost(request: Request) {
  const body = await request.json().catch(() => null) as { hash?: unknown; preset?: unknown } | null;
  const preset = PLAYBACK_QUALITY_PROFILES.find(profile => profile.id === body?.preset)?.id;
  if (!validHash(body?.hash) || (body.preset != null && !preset)) throw new CuratedLinkError("Invalid saved link or size preset.", 400);
  return refreshCuratedLink(body.hash, preset);
}

export async function curatedLinksDelete(url: URL) {
  const query = url.searchParams;
  const hash = query.get("group"), count = Number(query.get("count"));
  if (!validHash(hash) || !Number.isSafeInteger(count) || count < 1 || count > 2147483647) {
    throw new CuratedLinkError("Invalid saved link or coverage count.", 400);
  }
  return deleteCuratedLink(hash, count);
}

export async function curatedLinksResponse(action: () => Promise<unknown>) {
  try { return Response.json(await action(), { headers: NO_STORE }); }
  catch (error) {
    return Response.json({ detail: error instanceof CuratedLinkError ? error.message : "Saved links are temporarily unavailable." },
      { status: error instanceof CuratedLinkError ? error.status : 503, headers: NO_STORE });
  }
}
