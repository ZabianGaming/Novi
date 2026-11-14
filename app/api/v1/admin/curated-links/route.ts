import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { curatedLinkDetails, CuratedLinkError, deleteCuratedLink, listCuratedLinks, refreshCuratedLink } from "@/modules/acquisition/curated-link-dashboard";
import { PLAYBACK_QUALITY_PROFILES } from "@/modules/profiles/playback-quality";
import { NO_STORE } from "@/modules/http/problem";

const headers = NO_STORE;
const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

export async function GET(request: Request) {
  return admin(async () => {
    const query = new URL(request.url).searchParams;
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
  });
}

export async function POST(request: Request) {
  return admin(async () => {
    const body = await request.json().catch(() => null) as { hash?: unknown; preset?: unknown } | null;
    const preset = PLAYBACK_QUALITY_PROFILES.find(profile => profile.id === body?.preset)?.id;
    if (!validHash(body?.hash) || (body.preset != null && !preset)) throw new CuratedLinkError("Invalid saved link or size preset.", 400);
    return refreshCuratedLink(body.hash, preset);
  });
}

export async function DELETE(request: Request) {
  return admin(async () => {
    const query = new URL(request.url).searchParams;
    const hash = query.get("group"), count = Number(query.get("count"));
    if (!validHash(hash) || !Number.isSafeInteger(count) || count < 1 || count > 2147483647) {
      throw new CuratedLinkError("Invalid saved link or coverage count.", 400);
    }
    return deleteCuratedLink(hash, count);
  });
}

async function admin(action: () => Promise<unknown>) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to manage saved links." }, { status: 401, headers });
  if (!isAdmin(user)) return Response.json({ detail: "Only administrators can manage saved links." }, { status: 403, headers });
  try { return Response.json(await action(), { headers }); }
  catch (error) {
    return Response.json({ detail: error instanceof CuratedLinkError ? error.message : "Saved links are temporarily unavailable." },
      { status: error instanceof CuratedLinkError ? error.status : 503, headers });
  }
}
