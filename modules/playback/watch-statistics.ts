export interface StatisticsRange { from: string; to: string }
export interface WatchStatistics {
  userId: string; accountSeconds: number; timeZone: string;
  unmeasuredPlaybackViewings: number; measurementStatus: "observed_only";
  days: Array<{ date: string; seconds: number }>;
}
const DAY = 86_400_000;
function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}
export function validStatisticsRange({ from, to }: StatisticsRange) {
  return validDate(from) && validDate(to) && to >= from && Date.parse(to) - Date.parse(from) <= 365 * DAY;
}
export function validStatisticsZone(zone: string) {
  if (zone.length > 100 || zone !== "UTC" && (!zone.includes("/") || /^(posix|right)\//.test(zone))) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}
export function recentStatisticsRange(now = new Date(), zone = "UTC", days = 30): StatisticsRange {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)!.value;
  const to = `${part("year")}-${part("month")}-${part("day")}`;
  return { from: new Date(Date.parse(to) - (days - 1) * DAY).toISOString().slice(0, 10), to };
}
export function formatWatchDuration(seconds: number) {
  if (seconds > 0 && seconds < 1) return "<1 second";
  const total = Math.floor(seconds), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), remainder = total % 60;
  return [hours ? `${hours}h` : "", minutes ? `${minutes}m` : "", remainder || !total ? `${remainder}s` : ""].filter(Boolean).join(" ");
}
export function readWatchStatistics(value: unknown, owner: string, range: StatisticsRange): WatchStatistics {
  const data = value as WatchStatistics;
  if (!data || data.userId !== owner || typeof data.timeZone !== "string" || !validStatisticsZone(data.timeZone)
    || data.measurementStatus !== "observed_only" || !Number.isFinite(data.accountSeconds) || data.accountSeconds < 0
    || !Number.isSafeInteger(data.unmeasuredPlaybackViewings) || data.unmeasuredPlaybackViewings < 0
    || !Array.isArray(data.days) || !validStatisticsRange(range)
    || data.days.length !== (Date.parse(range.to) - Date.parse(range.from)) / DAY + 1
    || data.days.some((day, index) => !day || day.date !== new Date(Date.parse(range.from) + index * DAY).toISOString().slice(0, 10)
      || typeof day.seconds !== "number" || !Number.isFinite(day.seconds) || day.seconds < 0)) throw new Error("Watch statistics could not be loaded for this account.");
  return data;
}
