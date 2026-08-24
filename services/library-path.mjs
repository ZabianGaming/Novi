import { isAbsolute, resolve, sep } from "node:path";

/**
 * Re-verify a path rendered by the web app. The worker owns the filesystem, so
 * it never trusts a caller's containment check, only its own.
 */
export function safeRelativePath(value, root) {
  if (typeof value !== "string" || !value.trim()) return null;
  if (isAbsolute(value) || /^[A-Za-z]:/.test(value)) return null;
  const target = resolve(root, value);
  const base = resolve(root);
  return target === base || target.startsWith(base + sep) ? target : null;
}
