import { isAdmin } from "@/modules/accounts/roles"; import { getNoviUser } from "@/modules/accounts/supabase-server"; import { systemHealth } from "@/modules/observability/health"; import { metricsSnapshot } from "@/modules/observability/metrics"; import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor, json } from "@/modules/http/problem";
const problem = problemFor("System health error");
export async function GET() { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to view system health."); if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view system health."); return json({ health: await systemHealth(getRuntimeBindings().DB), metrics: metricsSnapshot() }); }
