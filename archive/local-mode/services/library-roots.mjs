import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { isPathWithinRoot } from "./library-path.mjs";

// "/" is refused only as an exact match: treating it as a prefix would refuse
// every absolute path. "/var" is deliberately absent, because /var/lib is a
// normal place to keep data on Linux and macOS puts temp directories there.
const POSIX_SYSTEM_ROOTS = ["/etc", "/usr", "/bin", "/sbin", "/boot", "/dev", "/proc", "/sys", "/System", "/Library", "/Applications"];

function windowsSystemRoots(environment) {
  return [environment.SystemRoot, environment.windir, environment.ProgramFiles, environment["ProgramFiles(x86)"], environment.ProgramData, "C:\\Windows"]
    .filter((value) => typeof value === "string" && value.trim());
}

/** Refuse the operating system's own directories, and anything inside them. */
export function isSystemPath(base, { pathApi = path, platform = process.platform, environment = process.env } = {}) {
  if (typeof base !== "string" || !base.trim()) return false;
  if (/^[A-Za-z]:[\\/]?$/.test(base.trim())) return true;
  const target = pathApi.resolve(base);
  // A POSIX filesystem root is never a suitable library. Windows drive roots
  // are covered above, while a UNC share root (\\server\media) is deliberately
  // allowed because a dedicated NAS share can itself be the library boundary.
  if (platform !== "win32" && target === pathApi.parse(target).root) return true;
  const roots = platform === "win32" ? windowsSystemRoots(environment) : POSIX_SYSTEM_ROOTS;
  return roots.some((system) => isPathWithinRoot(target, pathApi.resolve(system), pathApi));
}

/**
 * Judge one admin-supplied base. Requiring the directory to already exist is
 * deliberate: a typo then fails loudly instead of quietly creating /mnt/tpyo.
 */
export async function inspectBase(base) {
  const value = typeof base === "string" ? base.trim() : "";
  if (!value) return { base: "", absolute: true, exists: true, writable: true, allowed: true, detail: "Uses the media worker's default library root." };
  if (!path.isAbsolute(value)) return { base: value, absolute: false, exists: false, writable: false, allowed: false, detail: "The base path must be absolute." };
  if (isSystemPath(value)) return { base: value, absolute: true, exists: false, writable: false, allowed: false, detail: "That is a system directory and cannot hold the library." };
  let information = null;
  try { information = await stat(value); } catch { return { base: value, absolute: true, exists: false, writable: false, allowed: false, detail: "That directory does not exist. Create it first." }; }
  if (!information.isDirectory()) return { base: value, absolute: true, exists: true, writable: false, allowed: false, detail: "That path is not a directory." };
  try { await access(value, constants.W_OK); } catch { return { base: value, absolute: true, exists: true, writable: false, allowed: false, detail: "That directory is not writable by the media worker." }; }
  return { base: value, absolute: true, exists: true, writable: true, allowed: true, detail: "Ready." };
}
