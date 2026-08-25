export function isUpcomingRelease(item: { releaseDate?: string | null; year?: string | null }, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  if (item.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(item.releaseDate)) return item.releaseDate > today;
  const year = Number(item.year);
  return Number.isInteger(year) && year > now.getUTCFullYear();
}

export function releaseLabel(date: string | null | undefined) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}
