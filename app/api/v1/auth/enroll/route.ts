import { getEnrollmentConfiguration, validServerAccessCode } from "@/modules/accounts/enrollment-config";
import { EnrollmentError, provisionPasswordSetup } from "@/modules/accounts/enrollment";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";

const attempts = new Map<string, { count: number; resetAt: number }>();

export async function POST(request: Request) {
  if (!getSupabaseAuthConfiguration().configured || !getEnrollmentConfiguration().configured) return problem(503, "enrollment_unavailable", "This Novi server is not accepting account enrollment yet.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_enrollment", "Server URL, access code, and email are required."); }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const code = typeof input.accessCode === "string" ? input.accessCode.trim() : "";
  const serverUrl = validOrigin(input.serverUrl);
  const requestOrigin = new URL(request.url).origin;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !serverUrl || serverUrl !== requestOrigin) return problem(400, "invalid_enrollment", "The server URL or email address is invalid.");
  const rateKey = `${clientAddress(request)}:${email}`; if (!takeAttempt(rateKey)) return problem(429, "enrollment_rate_limited", "Too many enrollment attempts. Try again in fifteen minutes.");
  if (!await validServerAccessCode(code)) return problem(403, "server_access_denied", "The server URL and access code do not match this Novi server.");
  try { await provisionPasswordSetup(email); return Response.json({ state: "email-sent", detail: "Check your email to create a password for this Novi server." }, { status: 202, headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(502, "enrollment_failed", "Novi could not create the account setup email."); }
}

function takeAttempt(key: string) { const now = Date.now(); const current = attempts.get(key); if (!current || current.resetAt <= now) { attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 }); return true; } if (current.count >= 5) return false; current.count += 1; return true; }
function clientAddress(request: Request) { return request.headers.get("cf-connecting-ip") || request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"; }
function validOrigin(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value.trim()); return url.protocol === "https:" || url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || isPrivateIpv4(url.hostname)) ? url.origin : null; } catch { return null; } }
function isPrivateIpv4(host: string) { return /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Server enrollment error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", ...(status === 429 ? { "retry-after": "900" } : {}) } }); }
