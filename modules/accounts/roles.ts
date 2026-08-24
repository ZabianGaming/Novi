export type AccountRole = "owner" | "admin" | "member";

/** Every privileged check in Novi goes through this one predicate. */
export function isAdmin(user: { role: AccountRole } | null | undefined) {
  return user?.role === "owner" || user?.role === "admin";
}

export function normalizeRole(value: unknown): AccountRole {
  return value === "owner" || value === "admin" ? value : "member";
}

/**
 * Resolve the role for a signed-in identity. The configured owner email always
 * wins so a server cannot lock its operator out, and a stored `owner` role on
 * any other email is capped at `admin` so metadata alone can never grant user
 * administration.
 */
export function roleForClaims(email: string, appMetadata: Record<string, unknown>, ownerEmail: string | null): AccountRole {
  if (ownerEmail && email.toLowerCase() === ownerEmail.toLowerCase()) return "owner";
  return normalizeRole(appMetadata.novi_role) === "member" ? "member" : "admin";
}
