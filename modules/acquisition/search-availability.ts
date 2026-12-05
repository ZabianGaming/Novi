import type { SearchProviderStatus } from "../indexers/search.ts";

/** The longest wait Novi suggests; the indexer cooldowns are capped at 15 minutes. */
const MAX_SUGGESTED_WAIT_SECONDS = 15 * 60;
const DEFAULT_WAIT_SECONDS = 30;

export interface EmptySearchExplanation {
  /** Machine-readable reason, also the problem code. */
  code: "search_sources_busy" | "no_acquisition_candidate";
  status: number;
  /** Shown to the viewer as-is (web and TV). */
  message: string;
  /** Seconds until every busy source can be searched again; only when some were busy. */
  retryAfter?: number;
}

/**
 * Explain an empty search so the viewer knows whether to wait or give up.
 * A provider that was rate limited, paused after a failure or did not answer
 * is "busy": its absence says nothing about whether the title exists.
 */
export function explainEmptySearch(providers: readonly SearchProviderStatus[], now = Date.now()): EmptySearchExplanation {
  const busy = providers.filter(provider => provider.status === "failed");
  if (!busy.length) {
    return { code: "no_acquisition_candidate", status: 404, message: providers.length
      ? "Novi searched all of its sources and none had a playable copy of this title right now. New copies appear over time, so try again later."
      : "Novi could not find a playable copy of this title right now. Try again later." };
  }
  const retryTimes = busy.flatMap(provider => provider.retryAt && provider.retryAt > now ? [provider.retryAt] : []);
  const seconds = retryTimes.length ? Math.ceil((Math.max(...retryTimes) - now) / 1000) : DEFAULT_WAIT_SECONDS;
  const retryAfter = Math.min(Math.max(seconds, 5), MAX_SUGGESTED_WAIT_SECONDS);
  const wait = describeWait(retryAfter);
  const message = busy.length === providers.length
    ? `None of Novi's search sources could be reached just now. They are temporarily busy, which usually clears up on its own. Nothing is wrong with your device. Try again ${wait}.`
    : `Some search sources are temporarily busy (${busy.length} of ${providers.length} didn't answer), and the ones that did had no copy of this title. This usually clears up on its own. Try again ${wait}.`;
  return { code: "search_sources_busy", status: 503, message, retryAfter };
}

export function describeWait(seconds: number) {
  if (seconds <= 45) return "in about 30 seconds";
  if (seconds <= 90) return "in about a minute";
  return `in about ${Math.ceil(seconds / 60)} minutes`;
}
