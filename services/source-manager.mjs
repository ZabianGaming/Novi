import { randomUUID } from "node:crypto";

export class SourceManager {
  constructor({ resolveLocal, validateRemote }) { this.resolveLocal = resolveLocal; this.validateRemote = validateRemote; this.handles = new Map(); }
  async open(command) {
    validateCommand(command);
    const input = command.provider === "local" ? await this.resolveLocal(command.providerKey) : this.validateRemote(command.input);
    if (!input) throw new SourceOpenError("source_unavailable", "The media source could not be opened.");
    const reusable = [...this.handles.values()].find((entry) => entry.sourceId === command.sourceId && (!entry.expiresAt || Date.parse(entry.expiresAt) > Date.now() + 10_000));
    if (reusable) { reusable.references.add(command.sessionId); return publicHandle(reusable); }
    const handle = { handleId: `handle_${randomUUID().replaceAll("-", "")}`, sourceId: command.sourceId, input: String(input), closeToken: randomUUID(), supportsRange: command.supportsRange !== false, expiresAt: typeof command.expiresAt === "string" ? command.expiresAt : null, references: new Set([command.sessionId]) };
    this.handles.set(handle.handleId, handle); return publicHandle(handle);
  }
  renew(handleId, command) { const handle = this.handles.get(handleId); if (!handle) throw new SourceOpenError("handle_not_found", "The source handle no longer exists."); const input = command.input ? this.validateRemote(command.input) : null; if (input) handle.input = String(input); if (command.expiresAt) handle.expiresAt = command.expiresAt; return publicHandle(handle); }
  release(handleId, sessionId) { const handle = this.handles.get(handleId); if (!handle) return false; handle.references.delete(sessionId); if (handle.references.size) return false; this.handles.delete(handleId); return true; }
  privateHandle(handleId) { return this.handles.get(handleId) ?? null; }
  closeAll() { this.handles.clear(); }
}
export class SourceOpenError extends Error { constructor(code, message) { super(message); this.code = code; } }
function validateCommand(command) { if (!command || !["local", "torbox", "r2"].includes(command.provider) || !/^[A-Za-z0-9._:-]{1,128}$/.test(command.sourceId || "") || !/^[A-Za-z0-9._:-]{1,128}$/.test(command.sessionId || "") || typeof command.providerKey !== "string" || command.providerKey.length > 512) throw new SourceOpenError("invalid_source_command", "The source command is invalid."); }
function publicHandle(handle) { return { handleId: handle.handleId, sourceId: handle.sourceId, expiresAt: handle.expiresAt, closeToken: handle.closeToken, supportsRange: handle.supportsRange }; }
