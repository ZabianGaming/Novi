export type ContinueDismissals = Record<string, string>;
const titleKey = /^(movie|series):[1-9]\d*$/;

/** Small account preference, separate from progress, completion and viewing history. */
export function normalizeContinueDismissals(value: unknown): ContinueDismissals {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, stamp]) => titleKey.test(key) && typeof stamp === "string" && Number.isFinite(Date.parse(stamp)))
    .sort((a, b) => Date.parse(b[1] as string) - Date.parse(a[1] as string)).slice(0, 100));
}

export function continueTitleKey(item: { mediaType: string; tvdbId: number }) { return `${item.mediaType}:${item.tvdbId}`; }
export function continueDismissed(item: { mediaType: string; tvdbId: number; watchedAt: string }, dismissals: ContinueDismissals) {
  const stamp = dismissals[continueTitleKey(item)];
  return Boolean(stamp && Date.parse(stamp) >= Date.parse(item.watchedAt));
}
export function validContinueTarget(value: unknown): value is { mediaType: "movie" | "series"; tvdbId: number; expectedUserId: string } {
  if (!value || typeof value !== "object") return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).length === 3 && (input.mediaType === "movie" || input.mediaType === "series") && Number.isSafeInteger(input.tvdbId) && Number(input.tvdbId) > 0 && typeof input.expectedUserId === "string";
}
