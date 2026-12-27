import { completePasswordSetup, EnrollmentError } from "@/modules/accounts/enrollment";
import { problemFor, readJson, json } from "@/modules/http/problem";
const problem = problemFor("Account setup error");

/** Public: the emailed setup token is the authority. */
export async function POST(request: Request) {
  const value = await readJson(request, () => problem(400, "invalid_setup", "A setup link, name and password are required.")); if (value instanceof Response) return value;
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const displayName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 60) : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!displayName) return problem(400, "invalid_display_name", "Enter a display name.");
  if (password.length < 10) return problem(400, "invalid_password", "Use a password of at least 10 characters.");
  // Supabase hashes with bcrypt, which accepts no more than 72 bytes.
  if (new TextEncoder().encode(password).length > 72) return problem(400, "invalid_password", "Use a shorter password (up to 72 characters).");
  try { return json(await completePasswordSetup(input.token, password, displayName)); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(503, "setup_failed", "Novi could not finish setting up your account. Try again shortly."); }
}
