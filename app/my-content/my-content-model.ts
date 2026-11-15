import type { CollectionItemRef } from "@/modules/my-content/collections";
import type { MissingVideo } from "@/modules/my-content/library";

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

/** Moves the entry with `id` to where `target` is, shifting the others along. */
export function moveTo(order: string[], id: string, target: string): string[] {
  const from = order.indexOf(id), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return order;
  const next = order.slice(); next.splice(from, 1); next.splice(to, 0, id);
  return next;
}

/** Moves the entry with `id` one place earlier (-1) or later (1); at either end nothing changes. */
export function moveBy(order: string[], id: string, step: -1 | 1): string[] {
  const from = order.indexOf(id), to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return order;
  return moveTo(order, id, order[to]);
}

const refId = (ref: CollectionItemRef) => `web:${ref.id}:${ref.fileId}`;

/**
 * A reordered collection to save: the shown videos in their new order (removed ones left
 * out), then the `missing` ones no longer in AirLock, which are not shown and so kept as
 * they were. Stored references are reused unchanged.
 */
export function reorderedRefs(order: string[], refs: CollectionItemRef[], missing: string[]): CollectionItemRef[] {
  const byId = new Map(refs.map((ref) => [refId(ref), ref]));
  const shown = new Set(order), gone = new Set(missing);
  const ordered = order.flatMap((id) => {
    const stored = byId.get(id); if (stored) return [stored];
    const match = /^web:(\d{1,15}):(\d{1,15})$/.exec(id);
    return match ? [{ kind: "web" as const, id: Number(match[1]), fileId: Number(match[2]) }] : [];
  });
  return [...ordered, ...refs.filter((ref) => gone.has(refId(ref)) && !shown.has(refId(ref)))];
}

/** Every video a collection lists that is gone from AirLock, once each, with the collections listing it. */
export function missingVideos(collections: Array<{ id: string; name: string; missing: MissingVideo[] }>): Array<MissingVideo & { collections: Array<{ id: string; name: string }> }> {
  const found = new Map<string, MissingVideo & { collections: Array<{ id: string; name: string }> }>();
  for (const collection of collections) for (const video of collection.missing) {
    const entry = found.get(video.id) ?? { ...video, collections: [] };
    if (!entry.title && video.title) entry.title = video.title;
    entry.collections.push({ id: collection.id, name: collection.name });
    found.set(video.id, entry);
  }
  return [...found.values()].sort((left, right) => (left.title ?? left.fileName ?? "").localeCompare(right.title ?? right.fileName ?? ""));
}

/** Upload size limits per artwork slot: [max width, max height]. */
export const ARTWORK_LIMITS = { poster: [800, 1200], wallpaper: [1920, 1080] } as const;

/** Scales to fit inside the box, keeping the shape; never enlarges. */
export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
