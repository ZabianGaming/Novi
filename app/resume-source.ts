import { fetchWithTorBoxRetry } from "./torbox-retry.ts";
import { parsePlaybackTarget } from "./watch/playback-target.ts";

type ResumeTarget = { tvdbId:number; mediaType:"movie"|"series"; seasonNumber?:number; episodeNumber?:number };

/** Resolve only owned server history; never rank new releases while that file exists. */
export async function previousPlaybackSource(target: ResumeTarget, deviceId: string, update: (message:string) => void, signal?: AbortSignal, options: { fetcher?:typeof fetch; wait?:(ms:number,signal?:AbortSignal)=>Promise<void> } = {}) {
  for (let attempt = 0; attempt < 40; attempt++) {
    signal?.throwIfAborted();
    const response = await fetchWithTorBoxRetry("/api/v1/playback/resume", { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify({ tvdbId:target.tvdbId, mediaType:target.mediaType, season:target.seasonNumber, episode:target.episodeNumber, deviceId }), signal }, update, options);
    const result = await response.json() as { state?:string; streamHref?:string; detail?:string };
    if (!response.ok) throw new Error(result.detail || "Novi could not check the previously watched file. Try again shortly.");
    if (result.state === "missing") return null;
    if (result.state === "ready" && result.streamHref) {
      const parsed = parsePlaybackTarget(result.streamHref);
      if (!parsed.resumeSource || parsed.context?.tvdbId !== target.tvdbId || parsed.context.mediaType !== target.mediaType || target.mediaType === "series" && (parsed.context.seasonNumber !== target.seasonNumber || parsed.context.episodeNumber !== target.episodeNumber)) throw new Error("The saved playback source does not match this title or episode.");
      return result.streamHref;
    }
    if (result.state !== "preparing") throw new Error("Novi returned an invalid saved playback source.");
    update(result.detail || "Waiting for the previously watched file to become ready…");
    await (options.wait ?? wait)(3000,signal);
  }
  throw new Error("Your previously watched file is still preparing. Try resuming again shortly.");
}

function wait(ms:number, signal?:AbortSignal) {
  return new Promise<void>((resolve,reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const cancel = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort",cancel); resolve(); },ms);
    signal?.addEventListener("abort",cancel,{ once:true });
  });
}
