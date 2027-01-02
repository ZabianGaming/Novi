import { TorBoxClient, TorBoxClientError } from "../torbox/client.ts";
import { parseMediaTarget, validVersionId } from "./saved-media-types.ts";
import { SavedMediaError, setSavedMediaDefault } from "./saved-media-store.ts";
import { NO_STORE } from "../http/problem.ts";

// Account downloads, AirLock and the default movie version, for the Saved
// versions page in Novi and the local curation app. Links themselves are in
// title-links-api.ts. Callers authorize the request before calling these.
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const MAX_BODY = 20_000;

export async function savedVersionsGet(url: URL) {
  const params = url.searchParams, page = Number(params.get("page") ?? 0);
  if (params.get("mode") !== "account" || !Number.isInteger(page) || page < 0 || page > 400) throw new SavedMediaError("Invalid saved versions request.", 400);
  const query = (params.get("q") ?? "").slice(0, 150).toLowerCase();
  const downloads = (await new TorBoxClient().listDownloads()).filter(download => download.hash && download.name.toLowerCase().includes(query));
  return { downloads: downloads.slice(page * 50, page * 50 + 50).map(({ id, name, size, ready, airlocked }) => ({ id, name, size, ready, airlocked })), total: downloads.length };
}

export async function savedVersionsPost(request: Request) {
  const text = Number(request.headers.get("content-length") ?? 0) > MAX_BODY ? null : await request.text();
  if (text === null || text.length > MAX_BODY) throw new SavedMediaError("This request is too large.", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { throw new SavedMediaError("A JSON request is required.", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SavedMediaError("Invalid request.", 400);
  if (body.action === "airlock") {
    if (!positive(body.torrentId) || typeof body.protect !== "boolean") throw new SavedMediaError("Choose a torrent and protection action.", 400);
    const download = await new TorBoxClient().setAirlocked(body.torrentId, body.protect);
    return { airlocked: download.airlocked === true, pending: download.airlockPending === true };
  }
  if (body.action !== "default" || body.versionId !== null && !validVersionId(body.versionId)) throw new SavedMediaError("Choose a saved default version.", 400);
  let media;
  try { media = parseMediaTarget(body); } catch (error) { throw new SavedMediaError((error as Error).message, 400); }
  await setSavedMediaDefault(media, null, body.versionId);
  return { saved: true };
}

export async function savedVersionsResponse(action: () => Promise<unknown>) {
  try { return Response.json(await action(), { headers: NO_STORE }); }
  catch (error) {
    const known = error instanceof SavedMediaError || error instanceof TorBoxClientError;
    return Response.json({ detail: known ? error.message : "Saved versions are temporarily unavailable." },
      { status: known ? error.status : 503, headers: NO_STORE });
  }
}
