import path from "node:path";

/**
 * Check containment without assuming either POSIX or Windows separators.
 * Accepting a path implementation also lets the contract be tested for both
 * operating-system families on every CI runner.
 */
export function isPathWithinRoot(value, root, pathApi = path) {
  const target = pathApi.resolve(value);
  const base = pathApi.resolve(root);
  const relative = pathApi.relative(base, target);
  return relative === "" || (!relative.startsWith(`..${pathApi.sep}`) && relative !== ".." && !pathApi.isAbsolute(relative));
}

/**
 * Re-verify a path rendered by the web app. The worker owns the filesystem, so
 * it never trusts a caller's containment check, only its own.
 */
export function safeRelativePath(value, root, pathApi = path) {
  if (typeof value !== "string" || !value.trim()) return null;
  if (pathApi.isAbsolute(value) || /^[A-Za-z]:/.test(value)) return null;
  const target = pathApi.resolve(root, value);
  return isPathWithinRoot(target, root, pathApi) ? target : null;
}
