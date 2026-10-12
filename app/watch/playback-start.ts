type PlayableMedia = { play(): Promise<void> };
export type PlaybackStartResult = "started" | "blocked" | "interrupted" | "failed";

/** Call play immediately, while a button's user activation is still valid. */
export async function attemptPlayback(media: PlayableMedia): Promise<PlaybackStartResult> {
  try { await media.play(); return "started"; }
  catch (error) {
    const name = error && typeof error === "object" && "name" in error ? error.name : null;
    if (name === "NotAllowedError") return "blocked";
    if (name === "AbortError") return "interrupted";
    return "failed";
  }
}

/** Preserve the original gesture, and never resolve a stream after its UI closed. */
export async function prepareLaunchedPlayback<T>(prime: () => void, acquire: () => Promise<string>, resolve: (href: string) => Promise<T>, signal: AbortSignal): Promise<{ href: string; delivery: T } | null> {
  if (signal.aborted) return null;
  prime();
  const href = await acquire();
  if (signal.aborted) return null;
  const delivery = await resolve(href);
  return signal.aborted ? null : { href, delivery };
}
