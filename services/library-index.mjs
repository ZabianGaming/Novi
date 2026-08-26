import { watch } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative, resolve } from "node:path";

export class LibraryIndex {
  constructor(snapshotRoot, { maxEntries = 250_000, maxDepth = 32, debounceMs = 750, reconcileMs = 15 * 60_000 } = {}) {
    this.snapshotRoot = snapshotRoot; this.maxEntries = maxEntries; this.maxDepth = maxDepth; this.debounceMs = debounceMs; this.entries = new Map();
    this.timer = setInterval(() => { for (const entry of this.entries.values()) { entry.dirty = true; void this.schedule(entry); } }, reconcileMs); this.timer.unref();
  }
  async configure(bases) {
    const wanted = new Set(bases.filter(Boolean).map((base) => resolve(base)));
    for (const [base, entry] of this.entries) if (!wanted.has(base)) { entry.watcher?.close(); clearTimeout(entry.debounce); this.entries.delete(base); }
    for (const base of wanted) if (!this.entries.has(base)) { const entry = { base, files: [], dirty: true, scanning: null, watcher: null, debounce: null, warnings: [], lastScanAt: null }; this.entries.set(base, entry); await this.load(entry); this.startWatcher(entry); }
  }
  async files(base) { const target = resolve(base); await this.configure([...this.entries.keys(), target]); const entry = this.entries.get(target); if (entry.dirty || !entry.lastScanAt) await this.reconcile(entry); return entry.files; }
  status() { return [...this.entries.values()].map(({ base, files, dirty, warnings, lastScanAt }) => ({ base, files: files.length, dirty, warnings, lastScanAt })); }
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
    try { entry.watcher = watch(entry.base, { recursive: true }, () => { entry.dirty = true; void this.schedule(entry); }); entry.watcher.on("error", (error) => { entry.warnings = [...entry.warnings, { path: ".", detail: `Filesystem watcher: ${error.message}` }]; entry.watcher?.close(); entry.watcher = null; }); }
    catch (error) { entry.warnings = [{ path: ".", detail: `Filesystem watcher unavailable; periodic reconciliation remains active: ${error instanceof Error ? error.message : "unknown error"}` }]; }
  }
  async schedule(entry) { clearTimeout(entry.debounce); entry.debounce = setTimeout(() => void this.reconcile(entry).catch((error) => { entry.warnings = [...entry.warnings, { path: ".", detail: error instanceof Error ? error.message : "Library reconciliation failed." }]; }), this.debounceMs); entry.debounce.unref(); }
  snapshotPath(base) { return join(this.snapshotRoot, `${createHash("sha256").update(base.toLowerCase()).digest("hex")}.json`); }
  async load(entry) { try { const value = JSON.parse(await readFile(this.snapshotPath(entry.base), "utf8")); if (value.base === entry.base && Array.isArray(value.files)) Object.assign(entry, { files: value.files, warnings: value.warnings || [], lastScanAt: value.lastScanAt || null }); } catch { /* The first scan creates the durable snapshot. */ } }
  async save(entry) { await mkdir(this.snapshotRoot, { recursive: true }); const target = this.snapshotPath(entry.base); await writeFile(`${target}.tmp`, JSON.stringify({ version: 1, base: entry.base, files: entry.files, warnings: entry.warnings, lastScanAt: entry.lastScanAt })); await rename(`${target}.tmp`, target); }
}
