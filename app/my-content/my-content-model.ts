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
