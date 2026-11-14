import type { CollectionItemRef } from "@/modules/my-content/collections";
import type { MyContentItem } from "@/modules/my-content/library";

/** The small line under a My Content card: file size and the day it was saved. */
export function myContentCardDetail(item: { size: number | null; addedAt: string | null }): string {
  const parts: string[] = [];
  if (typeof item.size === "number" && item.size > 0) {
    const gigabytes = item.size / 1024 ** 3;
    parts.push(gigabytes >= 1 ? `${gigabytes.toFixed(1)} GB` : `${Math.max(1, Math.round(item.size / 1024 ** 2))} MB`);
  }
  const added = item.addedAt ? new Date(item.addedAt) : null;
  if (added && !Number.isNaN(added.getTime())) parts.push(added.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }));
  return parts.join(" · ");
}


export interface EditorRow { id: string; title: string; customTitle: string; missing: boolean }

/** Editor rows in collection order, including videos that are no longer in AirLock. */
export function editorItems(refs: CollectionItemRef[], all: MyContentItem[]): EditorRow[] {
  const byId = new Map(all.map((item) => [item.id, item]));
  return refs.map((ref) => {
    const id = `web:${ref.id}:${ref.fileId}`; const item = byId.get(id);
    return { id, title: item?.title ?? "Missing video", customTitle: ref.title ?? "", missing: !item };
  });
}

export function toItemRefs(rows: Array<{ id: string; customTitle?: string }>): CollectionItemRef[] {
  return rows.flatMap((row): CollectionItemRef[] => {
    const match = /^web:(\d{1,15}):(\d{1,15})$/.exec(row.id);
    if (!match) return [];
    const title = row.customTitle?.trim();
    return [{ kind: "web", id: Number(match[1]), fileId: Number(match[2]), ...(title ? { title } : {}) }];
  });
}

/** Upload size limits per artwork slot: [max width, max height]. */
export const ARTWORK_LIMITS = { poster: [800, 1200], wallpaper: [1920, 1080] } as const;

/** Scales to fit inside the box, keeping the shape; never enlarges. */
export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
