import { watch } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative, resolve } from "node:path";
import { LibraryEventCoalescer } from "./library-monitor.mjs";

export class LibraryIndex {
  constructor(snapshotRoot, { maxEntries = 250_000, maxDepth = 32, debounceMs = 750, reconcileMs = 15 * 60_000 } = {}) {
    this.snapshotRoot = snapshotRoot; this.maxEntries = maxEntries; this.maxDepth = maxDepth; this.debounceMs = debounceMs; this.entries = new Map();
    this.timer = setInterval(() => { for (const entry of this.entries.values()) { entry.dirty = true; void this.reconcile(entry).catch((error) => this.warn(entry, error, "Library reconciliation failed.")); } }, reconcileMs); this.timer.unref();
  }
  async configure(bases) {
    const wanted = new Set(bases.filter(Boolean).map((base) => resolve(base)));
    for (const [base, entry] of this.entries) if (!wanted.has(base)) { entry.watcher?.close(); clearTimeout(entry.debounce); this.entries.delete(base); }
    for (const base of wanted) if (!this.entries.has(base)) { const entry = { base, files: [], dirty: true, scanning: null, watcher: null, debounce: null, coalescer: new LibraryEventCoalescer({ debounceMs: this.debounceMs, ignored: [/(?:^|\/)\.novi-(?:playback|jobs|backups)(?:\/|$)/, /(?:^|\/)\.staging(?:\/|$)/] }), warnings: [], lastScanAt: null, targetedRefreshes: 0 }; this.entries.set(base, entry); await this.load(entry); this.startWatcher(entry); }
  }
  async files(base) { const target = resolve(base); await this.configure([...this.entries.keys(), target]); const entry = this.entries.get(target); if (entry.dirty || !entry.lastScanAt) await this.reconcile(entry); return entry.files; }
  /**
   * Return the durable in-memory snapshot without putting a filesystem walk on
   * an interactive request. A stale or empty snapshot is refreshed in the
   * background for the next lookup.
   */
  async cachedFiles(base) { const target = resolve(base); await this.configure([...this.entries.keys(), target]); const entry = this.entries.get(target); if (entry.dirty || !entry.lastScanAt) void this.reconcile(entry).catch((error) => this.warn(entry, error, "Background library reconciliation failed.")); return entry.files; }
  status() { return [...this.entries.values()].map(({ base, files, dirty, warnings, lastScanAt, targetedRefreshes }) => ({ base, files: files.length, dirty, warnings, lastScanAt, targetedRefreshes })); }
  close() { clearInterval(this.timer); for (const entry of this.entries.values()) { entry.watcher?.close(); clearTimeout(entry.debounce); } this.entries.clear(); }
  async reconcile(entry) { if (entry.scanning) return entry.scanning; entry.scanning = this.scan(entry).finally(() => { entry.scanning = null; }); return entry.scanning; }
  async scan(entry) {
    const files = []; const warnings = []; const pending = [{ directory: entry.base, depth: 0 }]; let visited = 0;
    while (pending.length) {
      const current = pending.shift(); let children;
      try { children = await readdir(current.directory, { withFileTypes: true }); } catch (error) { warnings.push({ path: relative(entry.base, current.directory) || ".", detail: error instanceof Error ? error.message : "Directory could not be read." }); continue; }
      for (const child of children) {
        if (++visited > this.maxEntries) throw new Error(`Library scan exceeded the safe limit of ${this.maxEntries} entries.`);
        if (child.name.startsWith(".") || child.isSymbolicLink()) continue;
        const target = join(current.directory, child.name);
        if (child.isDirectory()) { if (current.depth >= this.maxDepth) warnings.push({ path: relative(entry.base, target), detail: `Maximum scan depth ${this.maxDepth} reached.` }); else pending.push({ directory: target, depth: current.depth + 1 }); continue; }
        if (!child.isFile()) continue;
        try { const information = await stat(target); files.push({ relativePath: relative(entry.base, target).split("\\").join("/"), size: information.size, modifiedMs: information.mtimeMs }); } catch (error) { warnings.push({ path: relative(entry.base, target), detail: error instanceof Error ? error.message : "File metadata could not be read." }); }
      }
    }
    files.sort((a, b) => a.relativePath.localeCompare(b.relativePath)); Object.assign(entry, { files, warnings, dirty: false, lastScanAt: new Date().toISOString() }); await this.save(entry); return files;
  }
  startWatcher(entry) {
    try { entry.watcher = watch(entry.base, { recursive: true }, (kind, fileName) => { if (!fileName) { entry.dirty = true; void this.reconcile(entry).catch((error) => this.warn(entry, error, "Library reconciliation failed.")); return; } entry.coalescer.add(entry.base, entry.base, join(entry.base, String(fileName)), kind); void this.schedule(entry); }); entry.watcher.on("error", (error) => { entry.warnings = [...entry.warnings, { path: ".", detail: `Filesystem watcher: ${error.message}` }]; entry.watcher?.close(); entry.watcher = null; entry.dirty = true; void this.reconcile(entry).catch((failure) => this.warn(entry, failure, "Watcher recovery reconciliation failed.")); }); }
    catch (error) { entry.warnings = [{ path: ".", detail: `Filesystem watcher unavailable; periodic reconciliation remains active: ${error instanceof Error ? error.message : "unknown error"}` }]; }
  }
  async schedule(entry) { clearTimeout(entry.debounce); entry.debounce = setTimeout(() => void this.refreshEvents(entry).catch((error) => this.warn(entry, error, "Targeted library refresh failed.")), this.debounceMs); entry.debounce.unref(); }
  async refreshEvents(entry) { const events = entry.coalescer.drain(Date.now() + this.debounceMs, 500); if (!events.length) return; for (const event of events) { const target = join(entry.base, event.relativePath); let information; try { information = await stat(target); } catch { information = null; } if (information?.isDirectory()) { entry.dirty = true; await this.reconcile(entry); return; } const index = entry.files.findIndex((file) => file.relativePath === event.relativePath); if (!information?.isFile()) { if (index >= 0) entry.files.splice(index, 1); } else { const value = { relativePath: event.relativePath, size: information.size, modifiedMs: information.mtimeMs }; if (index >= 0) entry.files[index] = value; else entry.files.push(value); } entry.targetedRefreshes += 1; } entry.files.sort((a, b) => a.relativePath.localeCompare(b.relativePath)); entry.lastScanAt = new Date().toISOString(); await this.save(entry); }
  warn(entry, error, fallback) { entry.warnings = [...entry.warnings, { path: ".", detail: error instanceof Error ? error.message : fallback }]; }
  snapshotPath(base) { return join(this.snapshotRoot, `${createHash("sha256").update(base.toLowerCase()).digest("hex")}.json`); }
  async load(entry) { try { const value = JSON.parse(await readFile(this.snapshotPath(entry.base), "utf8")); if (value.base === entry.base && Array.isArray(value.files)) Object.assign(entry, { files: value.files, warnings: value.warnings || [], lastScanAt: value.lastScanAt || null }); } catch { /* The first scan creates the durable snapshot. */ } }
  async save(entry) { await mkdir(this.snapshotRoot, { recursive: true }); const target = this.snapshotPath(entry.base); await writeFile(`${target}.tmp`, JSON.stringify({ version: 1, base: entry.base, files: entry.files, warnings: entry.warnings, lastScanAt: entry.lastScanAt })); await rename(`${target}.tmp`, target); }
}
