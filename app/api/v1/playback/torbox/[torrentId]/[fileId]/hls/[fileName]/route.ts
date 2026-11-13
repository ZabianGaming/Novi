import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { TorBoxClientError } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import { hlsArtifactResponse } from "@/modules/playback/hls-response";
import { problemFor } from "@/modules/http/problem";
const deliveryProblem = problemFor("Playback delivery error");
const problem = (status: number, code: string, detail: string) => deliveryProblem(status, code, detail, status === 503 ? { headers: { "retry-after": "3" } } : {});

export async function GET(_request: Request, context: { params: Promise<{ torrentId: string; fileId: string; fileName: string }> }) {
  const { torrentId: rawTorrentId, fileId: rawFileId, fileName } = await context.params;
  const torrentId = Number(rawTorrentId); const fileId = Number(rawFileId);
  if (!Number.isSafeInteger(torrentId) || torrentId <= 0 || !Number.isSafeInteger(fileId) || fileId < 0 || !/^(?:index\.m3u8|segment-\d{5}\.ts)$/.test(fileName)) return problem(400, "invalid_playback_artifact", "The playback artifact is invalid.");
  const media = new LocalLibraryClient();
  try {
    // Every artifact prepares the session: the worker owns encoder state, so a
    // restart mid-playback must not strand a viewer on unservable segments.
    const source = await getGuardedTorBoxSource(torrentId, fileId);
    await media.prepareRemotePlayback({ torrentId, fileId, sourceUrl: source.url });
    const upstream = await media.remotePlayback(torrentId, fileId, fileName);
    return hlsArtifactResponse(upstream, fileName, "shared-hls");
  } catch (error) {
    if (error instanceof LocalLibraryError || error instanceof TorBoxClientError || error instanceof TorBoxStreamGuardError) return problem(error.status, error.code, error.message);
    return problem(502, "remote_playback_unavailable", "The compatible TorBox stream is unavailable.");
  }
}

