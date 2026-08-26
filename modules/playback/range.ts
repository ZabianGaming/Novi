export function parseSingleByteRange(header: string | null, size: number): { offset: number; length: number } | "unsatisfiable" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim()); if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(size) || size < 0) return "unsatisfiable";
  if (!match[1]) { const suffix = Number(match[2]); if (!Number.isSafeInteger(suffix) || suffix <= 0 || size === 0) return "unsatisfiable"; const length = Math.min(suffix, size); return { offset: size - length, length }; }
  const start = Number(match[1]); const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start < 0 || requestedEnd < start || start >= size) return "unsatisfiable";
  const end = Math.min(requestedEnd, size - 1); return { offset: start, length: end - start + 1 };
}
