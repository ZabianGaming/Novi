import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listFollows, setFollow } from "@/modules/audiobooks/store";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Author follow error");

export async function GET() { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to view followed authors."); try { return Response.json({ items: await listFollows(user.id) }, { headers: { "cache-control": "private, no-store" } }); } catch(error) { return personalDataProblem(error,"Author follow error"); } }
export async function PUT(request: Request) { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to follow authors."); const row = await body(request); const authorId = typeof row.authorId === "string" && /^OL\d+A$/i.test(row.authorId) ? row.authorId.toUpperCase() : null; const authorName = typeof row.authorName === "string" ? row.authorName.trim().slice(0, 240) : ""; if (!authorId || !authorName) return problem(400, "invalid_author", "A valid author is required."); try { await setFollow(user.id, authorId, authorName, row.followed !== false); return Response.json({ authorId, followed: row.followed !== false }, { headers: { "cache-control": "private, no-store" } }); } catch(error) { return personalDataProblem(error,"Author follow error"); } }
async function body(request: Request) { try { const value = await request.json(); return value && typeof value === "object" ? value as Record<string, unknown> : {}; } catch { return {}; } }
