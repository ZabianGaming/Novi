import type { AcquisitionInput, WatchState } from "./service";

/**
 * Direct playback must land on a TorBox file. The browser then checks the actual
 * format; Novi does not probe files itself.
 */
export async function verifyWatchDynamicRange(state: WatchState, input: AcquisitionInput): Promise<WatchState> {
  if (input.directOnly && state.state === "ready" && !/^\/watch\/\d+\/\d+(?:[?]|$)/.test(state.streamHref ?? "")) return { state: "incompatible", rejectedSource: state.streamHref?.split("?")[0], detail: "Direct playback requires a compatible TorBox copy." };
  return state;
}
