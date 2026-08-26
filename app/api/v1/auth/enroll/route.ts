import { getEnrollmentConfiguration, validServerAccessCode } from "@/modules/accounts/enrollment-config";
import { EnrollmentError, provisionPasswordSetup } from "@/modules/accounts/enrollment";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { validEnrollmentOrigin } from "@/modules/accounts/request-origin";

const attempts = new Map<string, { count: number; resetAt: number }>();

export async function POST(request: Request) {
  if (!getSupabaseAuthConfiguration().configured || !getEnrollmentConfiguration().configured) return problem(503, "enrollment_unavailable", "This Novi server is not accepting account enrollment yet.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_enrollment", "Server URL, access code, and email are required."); }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const code = typeof input.accessCode === "string" ? input.accessCode.trim() : "";
  const serverUrl = validEnrollmentOrigin(input.serverUrl, request);
  if (!serverUrl) return problem(400, "invalid_server_url", "This signup page does not match the Novi server address. Reload the page and try again.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return problem(400, "invalid_email", "Enter a valid email address.");
  const rateKey = `${clientAddress(request)}:${email}`; if (!takeAttempt(rateKey)) return problem(429, "enrollment_rate_limited", "Too many enrollment attempts. Try again in fifteen minutes.");
  if (!await validServerAccessCode(code)) return problem(403, "server_access_denied", "The server access code is incorrect.");
  try { await provisionPasswordSetup(email, "", serverUrl); return Response.json({ state: "email-sent", detail: "Check your email to create a password for this Novi server." }, { status: 202, headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(providerStatus(error.status), error.code, error.message) : problem(424, "enrollment_failed", "Novi could not create the account setup email."); }
}

function takeAttempt(key: string) { const now = Date.now(); const current = attempts.get(key); if (!current || current.resetAt <= now) { attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 }); return true; } if (current.count >= 5) return false; current.count += 1; return true; }
function clientAddress(request: Request) { return request.headers.get("cf-connecting-ip") || request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"; }
function providerStatus(status: number) { return status === 502 ? 424 : status; }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Server enrollment error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", ...(status === 429 ? { "retry-after": "900" } : {}) } }); }
