import { checked, clientFor } from "../accounts/personal-data-cloud";
import { validViewingRecord, type ViewingRecord } from "./viewing-history";

export interface WatchContribution { viewing: ViewingRecord; streamId: string; sequence: number; startedAt: string; endedAt: string }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validWatchContribution(value: unknown): value is WatchContribution {
  if (!value || typeof value !== "object") return false;
  const item = value as WatchContribution;
  if (Object.keys(item).length !== 5 || !validViewingRecord(item.viewing) || item.viewing.origin !== "playback"
    || typeof item.streamId !== "string" || !uuid.test(item.streamId) || !Number.isSafeInteger(item.sequence) || item.sequence < 1
    || typeof item.startedAt !== "string" || typeof item.endedAt !== "string") return false;
  const start = Date.parse(item.startedAt), end = Date.parse(item.endedAt);
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end-start <= 15000
    && start >= Date.parse(item.viewing.firstObservedAt) && end <= Date.parse(item.viewing.lastObservedAt);
}
export function validTimelineDate(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
export function validTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 100 || value !== "UTC" && !value.includes("/") || /^(posix|right)\//.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}
export async function saveWatchTime(userId: string, items: WatchContribution[]) {
  const client = await clientFor(userId); checked(await client.rpc("novi_record_watch_time", { p_items: items }));
}
export async function watchTimeTotals(userId: string, from: string, to: string, key: string | null, viewingId: string | null) {
  const client = await clientFor(userId);
  return { userId, ...checked(await client.rpc("novi_watch_time_totals", { p_from: from, p_to: to, p_media_key: key, p_viewing_id: viewingId })) };
}
export async function saveViewingTimeZone(userId: string, timeZone: string) {
  const client = await clientFor(userId); checked(await client.rpc("novi_save_viewing_time_zone", { p_time_zone: timeZone }));
}
