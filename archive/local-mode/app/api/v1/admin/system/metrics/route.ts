import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { durableMetricsSnapshot } from "@/modules/observability/metrics";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { json } from "@/modules/http/problem";
export async function GET() { const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to view metrics." }, { status: 401 }); if (!isAdmin(user)) return Response.json({ detail: "Only administrators can view metrics." }, { status: 403 }); const database = getRuntimeBindings().DB; if (!database) return Response.json({ detail: "Metrics storage is unavailable." }, { status: 503 }); await ensureNoviSchema(database); return json({ metrics: await durableMetricsSnapshot(database) }); }
