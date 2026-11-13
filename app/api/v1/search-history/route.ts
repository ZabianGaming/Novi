import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listRecentSearches, updateRecentSearch } from "@/modules/accounts/recent-searches";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { readJson } from "@/modules/http/problem";

const headers = { "cache-control": "private, no-store" };
export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "Sign in to load recent searches.");
  try { return Response.json({ userId: user.id, queries: await listRecentSearches(user.id) }, { headers }); }
  catch (error) { return personalDataProblem(error, "Recent searches error"); }
}

async function mutate(request: Request, remove: boolean) {
  const user = await getNoviUser(); if (!user) return problem(401, "Sign in to update recent searches.");
  const value = await readJson(request, () => problem(400, "A recent search is required.")); if (value instanceof Response) return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return problem(400, "A recent search is required.");
  const row = value as Record<string, unknown>;
  if (typeof row.expectedUserId !== "string" || !row.expectedUserId) return problem(400, "An authenticated account is required.");
  if (row.expectedUserId !== user.id) return problem(409, "The signed-in account changed. Reload recent searches.");
  if (Object.keys(row).some(key => !["query", "expectedUserId"].includes(key)) || typeof row.query !== "string") return problem(400, "A valid recent search is required.");
  const query = row.query.trim();
  if (query.length < 2 || query.length > 120) return problem(400, "Searches must contain between 2 and 120 characters.");
  try { return Response.json({ userId: user.id, queries: await updateRecentSearch(user.id, query, remove) }, { headers }); }
  catch (error) { return personalDataProblem(error, "Recent searches error"); }
}
export function PUT(request: Request) { return mutate(request, false); }
export function DELETE(request: Request) { return mutate(request, true); }
function problem(status: number, detail: string) { return Response.json({ title: "Recent searches error", status, detail }, { status, headers: { ...headers, "content-type": "application/problem+json" } }); }
