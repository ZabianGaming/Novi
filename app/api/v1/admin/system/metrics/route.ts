import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { metricsSnapshot } from "@/modules/observability/metrics";
export async function GET() { const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to view metrics." }, { status: 401 }); if (!isAdmin(user)) return Response.json({ detail: "Only administrators can view metrics." }, { status: 403 }); return Response.json({ metrics: metricsSnapshot() }, { headers: { "cache-control": "private, no-store" } }); }
