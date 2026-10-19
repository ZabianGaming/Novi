import type { ActionTitle, RequestTarget } from "../acquisition-client";
export type DownloadState = "queued" | "acquiring" | "preparing" | "transferring" | "ready" | "handed-off" | "failed" | "interrupted" | "cancelled";
export interface DeviceDownload { id: string; title: ActionTitle; target: RequestTarget; state: DownloadState; detail: string; received: number; total: number | null; progress: number | null; sourceHref?: string; exportId?: string; fileName?: string; createdAt: string }
const key = (owner: string) => `novi:device-downloads:v1:${owner}`;
export function readDownloads(owner: string): DeviceDownload[] {
  try { const value = JSON.parse(localStorage.getItem(key(owner)) || "[]"); return Array.isArray(value) ? value.filter((item) => /^[a-f0-9-]{36}$/i.test(item?.id) && typeof item?.title?.name === "string").slice(0, 50) : []; } catch { return []; }
}
export function writeDownloads(owner: string, items: DeviceDownload[]) { localStorage.setItem(key(owner), JSON.stringify(items.slice(0, 50))); }
export async function downloadDirectory(owner: string) {
  if (!navigator.storage?.getDirectory) throw new Error("This browser cannot stage a file with progress. Use Download in browser below.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(owner));
  const suffix = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return (await navigator.storage.getDirectory()).getDirectoryHandle(`novi-downloads-${suffix}`, { create: true });
}
