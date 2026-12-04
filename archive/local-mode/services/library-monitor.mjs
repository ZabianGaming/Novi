import { relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

export class LibraryEventCoalescer {
  constructor({ debounceMs = 500, ignored = [] } = {}) { this.debounceMs = debounceMs; this.ignored = ignored; this.events = new Map(); }
  add(rootKey, root, absolutePath, kind, previousAbsolutePath) {
    const relativePath = safeRelative(root, absolutePath); if (relativePath === null || this.ignored.some((pattern) => pattern.test(relativePath))) return false;
    const previousRelativePath = previousAbsolutePath ? safeRelative(root, previousAbsolutePath) : undefined;
    const event = { id: randomUUID(), rootKey, relativePath, kind, ...(previousRelativePath != null ? { previousRelativePath } : {}), observedAt: new Date().toISOString(), readyAt: Date.now() + this.debounceMs };
    const eventKey = `${rootKey}:${relativePath}`;
    for (const [key, existing] of this.events) if (existing.rootKey === rootKey && isParent(relativePath, existing.relativePath)) this.events.delete(key); else if (existing.rootKey === rootKey && isParent(existing.relativePath, relativePath)) return true;
    this.events.set(eventKey, event); return true;
  }
  drain(now = Date.now(), limit = 500) { const ready = [...this.events.values()].filter((event) => event.readyAt <= now).sort((a, b) => a.observedAt.localeCompare(b.observedAt)).slice(0, limit); for (const event of ready) this.events.delete(`${event.rootKey}:${event.relativePath}`); return ready.map((value) => { const { readyAt, ...event } = value; void readyAt; return event; }); }
}
function safeRelative(root, target) { const base = resolve(root); const absolute = resolve(target); if (absolute !== base && !absolute.startsWith(`${base}${sep}`)) return null; const value = relative(base, absolute).replaceAll("\\", "/"); return value === "." ? "" : value; }
function isParent(parent, child) { return parent === "" || child.startsWith(`${parent}/`); }
