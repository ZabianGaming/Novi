/** The web player renders its separately discovered English WebVTT track.
 * Embedded streams must stay off here; selecting one can require unsupported
 * bitmap burn-in and would make the player's CC Off switch ineffective. */
export function webPlaybackRequest(deviceId: string, startPositionSeconds: number, quality: "auto" | "original" | number, audioStreamIndex: number | null) {
  return { deviceId, startPositionSeconds, quality, audioStreamIndex, subtitleStreamIndex: "off" as const };
}

export class PlaybackSessionRequestError extends Error {
  readonly status: number;
  constructor(status: number, detail: unknown) {
    super(typeof detail === "string" && detail.length > 0 && detail.length <= 500 ? detail : "Novi could not prepare playback. Close the player and try again.");
    this.status = status;
  }
  get canUseCompatibilityFallback() { return this.status >= 500; }
}
