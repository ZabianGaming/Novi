export type AccountRole = "owner" | "admin" | "member";

/** Every privileged check in Novi goes through this one predicate. */
export function isAdmin(user: { role: AccountRole } | null | undefined) {
  return user?.role === "owner" || user?.role === "admin";
}

export function normalizeRole(value: unknown): AccountRole {
  return value === "owner" || value === "admin" ? value : "member";
}
