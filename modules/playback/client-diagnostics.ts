const PLAYBACK_DIAGNOSTIC_EVENTS = new Set(["link-warmup", "slow-start-wait", "link-refresh-start", "link-prepared", "link-activated", "link-refresh-failed", "provider-conversion", "source-success", "frame-sample", "attached", "first-frame", "loadstart", "loadedmetadata", "loadeddata", "canplay", "canplaythrough", "playing", "waiting", "stalled", "suspend", "seeking", "seeked", "pause", "error", "ended", "abort", "emptied", "no-progress", "play-started", "play-blocked", "play-failed", "play-interrupted", "hls-error", "seek-requested", "seek-rejected", "intro-button", "intro-provider"]);
const INTRO_BUTTON_STATUSES = new Set(["shown", "no-marker", "provider-conversion", "invalid-marker", "timeline-unavailable", "duration-mismatch", "player-not-ready", "before-intro", "after-intro", "native-fullscreen", "menu-open"]);
const WARMUP_OUTCOMES = new Set(["ready", "failed", "timeout"]);
const INTRO_LOOKUP_STATUSES = new Set(["matched", "no-data", "version-mismatch", "ambiguous", "unavailable"]);

/** Accept only bounded playback facts, never URLs, tokens or raw error messages. */
export function validatePlaybackDiagnostics(input: unknown) {
  if (!input || typeof input !== "object" || !("events" in input) || !Array.isArray(input.events) || !input.events.length || input.events.length > 8) throw new Error("Invalid diagnostics.");
  return input.events.map((value: unknown) => {
    if (!value || typeof value !== "object") throw new Error("Invalid event.");
    const row = value as Record<string, unknown>;
    if (typeof row.event !== "string" || !PLAYBACK_DIAGNOSTIC_EVENTS.has(row.event)) throw new Error("Invalid event.");
    const detail: Record<string, unknown> = {};
    for (const key of ["warmupMs", "playedSeconds", "playedFrames", "droppedFramesDelta", "elapsedMs", "requestedPosition", "position", "duration", "readyState", "networkState", "errorCode", "videoWidth", "videoHeight", "renderedWidth", "renderedHeight", "viewportWidth", "viewportHeight", "decodedFrames", "droppedFrames"]) {
      const number = row[key]; if (typeof number === "number" && Number.isFinite(number) && number >= 0 && number <= 1e12) detail[key] = number;
    }
    for (const key of ["paused", "ended", "seeking", "fatal", "fullscreen", "required"]) if (typeof row[key] === "boolean") detail[key] = row[key];
    for (const key of ["delivery", "hlsType", "hlsDetails", "visibility"]) if (typeof row[key] === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(row[key] as string)) detail[key] = row[key];
    if (row.event === "intro-button") {
      if (typeof row.introStatus === "string" && INTRO_BUTTON_STATUSES.has(row.introStatus)) detail.introStatus = row.introStatus;
      if (typeof row.hasIntroMarker === "boolean") detail.hasIntroMarker = row.hasIntroMarker;
    }
    if (row.event === "link-warmup" && typeof row.outcome === "string" && WARMUP_OUTCOMES.has(row.outcome)) detail.outcome = row.outcome;
    if (row.event === "intro-provider" && typeof row.markerLookup === "string" && INTRO_LOOKUP_STATUSES.has(row.markerLookup)) detail.markerLookup = row.markerLookup;
    if (Array.isArray(row.buffered)) detail.buffered = row.buffered.slice(-3).filter((range) => Array.isArray(range) && range.length === 2 && range.every((number) => typeof number === "number" && Number.isFinite(number) && number >= 0 && number <= 604800) && range[1] >= range[0]);
    return { event: row.event, detail };
  });
}
