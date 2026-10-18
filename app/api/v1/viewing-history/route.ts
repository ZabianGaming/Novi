import { getNoviUser } from "@/modules/accounts/supabase-server";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { decodeHistoryCursor, listViewingHistory, saveViewingHistory, validViewingRecord } from "@/modules/playback/viewing-history";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to load viewing history.");
  const query = new URL(request.url).searchParams;
  if (query.get("expectedUserId") !== user.id) return problem(409, "account_changed", "The signed-in account changed.");
  let cursor; const limit = Number(query.get("limit") ?? 50), key = query.get("key");
  try {
    if ([...query.keys()].some(key => !["expectedUserId", "limit", "cursor", "key"].includes(key)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || key !== null && !/^(movie:\d+|series:\d+:s\d+:e\d+|book:OL\d+W)$/.test(key)) throw new TypeError();
    cursor = decodeHistoryCursor(query.get("cursor"));
  } catch { return problem(400, "invalid_history_page", "A valid page size and cursor are required."); }
  try { return Response.json(await listViewingHistory(user.id, limit, cursor, key), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return personalDataProblem(error, "Viewing history error"); }
}
export async function POST(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to save viewing history.");
  if (Number(request.headers.get("content-length")) > 524288) return problem(413, "history_batch_too_large", "The viewing batch is too large.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_viewing_batch", "A viewing batch is required."); }
  const body = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (body?.expectedUserId !== user.id) return problem(409, "account_changed", "Keep viewing history with its original account.");
  if (!Array.isArray(body.items) || body.items.length > 100 || JSON.stringify(body).length > 524288 || !body.items.every(validViewingRecord)) return problem(400, "invalid_viewing_batch", "The viewing batch contains an invalid record.");
  try { await saveViewingHistory(user.id, body.items); return Response.json({ saved: body.items.length }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return personalDataProblem(error, "Viewing history error"); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Viewing history error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
