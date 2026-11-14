import type { TorBoxSourceKind } from "./client.ts";

/** A TorBox file: a torrent file, or a web download (pasted link) file. */
export interface TorBoxSourceRef { kind: TorBoxSourceKind; id: number; fileId: number }

/**
 * Provider keys stored with media sources. Torrent keys predate web downloads
 * and stay `<id>:<file>`; web keys are `web:<id>:<file>`.
 */
export function parseTorBoxSourceKey(key: string): TorBoxSourceRef | null {
  const match = /^(web:)?(\d{1,15}):(\d{1,15})$/.exec(key);
  if (!match) return null;
  const id = Number(match[2]); const fileId = Number(match[3]);
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(fileId)) return null;
  return { kind: match[1] ? "web" : "torrent", id, fileId };
}

export function torBoxSourceKey(ref: TorBoxSourceRef): string {
  return `${ref.kind === "web" ? "web:" : ""}${ref.id}:${ref.fileId}`;
}
