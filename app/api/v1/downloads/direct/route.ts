import { getNoviUser } from "@/modules/accounts/supabase-server";
import { directDownload } from "@/modules/downloads/direct";
import { TorBoxClientError } from "@/modules/torbox/client";

export async function POST(request: Request) {
  const headers = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to download." }, { status: 401, headers });
  let href: unknown;
  try { const body = await request.json() as { href?: unknown } | null; href = body?.href; }
  catch { return Response.json({ detail: "A valid TorBox file is required." }, { status: 400, headers }); }
  try { return Response.json(await directDownload(href), { headers }); }
  catch (error) {
    const known = error instanceof TorBoxClientError;
    const messages: Record<string, string> = {
      invalid_download_source: "Select a valid TorBox file for direct download.",
      torbox_file_not_found: "That TorBox file is unavailable. Start again to find another source.",
      torbox_download_not_ready: "TorBox is still preparing this file. Try again shortly.",
      torbox_file_not_streamable: "That file is not a supported media file.",
      torbox_direct_credential_required: "TorBox requires account-key exposure for this link. Direct downloads are blocked by the server's credential policy.",
    };
    const detail = (known ? messages[error.code] : null) || "Could not obtain a safe TorBox download link. Try again shortly.";
    return Response.json({ detail }, { status: known ? error.status : 503, headers: { ...headers, ...(known && error.retryAfter ? { "retry-after": String(error.retryAfter) } : {}) } });
  }
}
