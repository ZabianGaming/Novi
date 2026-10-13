import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listWatchlist, setWatchlistItem, type WatchlistMediaType } from "@/modules/watchlist/store";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to view your watchlist.");
  const requested = new URL(request.url).searchParams.get("mediaType");
  const mediaType = requested === "movie" || requested === "series" || requested === "book" ? requested : null;
  try { return Response.json({ items: await listWatchlist(user.id, mediaType) }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return personalDataProblem(error, "Watchlist error"); }
}

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to update your watchlist.");
  const row = await request.json().catch(() => ({})) as Record<string, unknown>;
  const mediaType = validType(row.mediaType); const mediaId = validId(mediaType, row.mediaId); const title = text(row.title, 240);
  if (!mediaType || !mediaId || !title) return problem(400, "invalid_watchlist_item", "A valid movie, series, or book is required.");
  const imageUrl = https(row.imageUrl); const year = typeof row.year === "string" && /^\d{4}$/.test(row.year) ? row.year : null;
  const metadata = metadataFor(mediaType, row.metadata);
  try { await setWatchlistItem(user.id, { mediaType, mediaId, title, imageUrl, year, metadata }, row.starred !== false); }
  catch (error) { return personalDataProblem(error, "Watchlist error"); }
  return Response.json({ mediaType, mediaId, starred: row.starred !== false }, { headers: { "cache-control": "private, no-store" } });
}

function validType(value: unknown): WatchlistMediaType | null { return value === "movie" || value === "series" || value === "book" ? value : null; }
function validId(type: WatchlistMediaType | null, value: unknown) { if (typeof value !== "string") return null; return type === "book" ? /^OL\d+W$/i.test(value) ? value.toUpperCase() : null : /^\d+$/.test(value) && Number(value) > 0 ? value : null; }
function text(value: unknown, max: number) { return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null; }
function https(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
function metadataFor(mediaType: WatchlistMediaType, value: unknown): Record<string, unknown> { const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; if (mediaType === "book") return { author: text(row.author, 240) || "Unknown author", authorId: typeof row.authorId === "string" && /^OL\d+A$/i.test(row.authorId) ? row.authorId.toUpperCase() : null }; return { releaseDate: typeof row.releaseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.releaseDate) ? row.releaseDate : null, overview: text(row.overview, 2000) }; }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Watchlist error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
