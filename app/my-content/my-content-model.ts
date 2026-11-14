import type { CollectionItemRef } from "@/modules/my-content/collections";
import type { MyContentItem } from "@/modules/my-content/library";

/** A runtime as H:MM:SS, or M:SS under an hour. */
export function formatRuntime(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds), hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), rest = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

export type CardProgress = { positionSeconds: number; durationSeconds: number; completed: boolean } | null | undefined;

/** How far through a video is, 0–1, for the card's bar; null when there is nothing to show. */
export function progressFraction(progress: CardProgress): number | null {
  if (!progress || progress.completed || progress.positionSeconds < 5 || progress.durationSeconds <= 0) return null;
  return Math.min(1, progress.positionSeconds / progress.durationSeconds);
}

/** The small line under a My Content card: runtime (or how far you are) and the day it was saved. */
export function myContentCardDetail(item: { durationSeconds?: number | null; addedAt: string | null }, progress?: CardProgress): string {
  const parts: string[] = [];
  const runtime = formatRuntime(item.durationSeconds ?? progress?.durationSeconds);
  if (progress?.completed) parts.push("Watched");
  if (progressFraction(progress) !== null) parts.push(runtime ? `${formatRuntime(progress!.positionSeconds)} of ${runtime}` : `Watched to ${formatRuntime(progress!.positionSeconds)}`);
  else if (runtime) parts.push(runtime);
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
