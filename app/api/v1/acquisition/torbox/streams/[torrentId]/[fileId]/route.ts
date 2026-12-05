import { TorBoxClientError, assertBrowserSafeTorBoxUrl } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { problemFor, json } from "@/modules/http/problem";
const routeProblem = problemFor("TorBox streaming error");
const problem = (status: number, code: string, detail: string, retryAfter?: number) => routeProblem(status, code, detail, retryAfter ? { headers: { "retry-after": String(retryAfter) } } : {});

/** Resolve a guarded direct TorBox link for the raw-file preview. */
export async function POST(_request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  if (!await getNoviUser()) return problem(401,"authentication_required","Sign in to play this file.");
  const {torrentId,fileId} = await context.params;
  const torrent=Number(torrentId),file=Number(fileId);
  if (!Number.isSafeInteger(torrent) || torrent <= 0 || !Number.isSafeInteger(file) || file < 0) return problem(400,"invalid_torbox_file","Invalid TorBox stream selection.");
  try {
    const source=await getGuardedTorBoxSource(torrent,file);
    assertBrowserSafeTorBoxUrl(source.url);
    return json({delivery:"torbox-direct",streamUrl:source.url.toString()});
  } catch (error) {
    if (error instanceof TorBoxStreamGuardError || error instanceof TorBoxClientError) return problem(error.status,error.code,error.message,error.retryAfter);
    return problem(502,"torbox_stream_unavailable","The TorBox stream is currently unavailable.");
  }
}

