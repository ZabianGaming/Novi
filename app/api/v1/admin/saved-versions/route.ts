import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";
import { parseMediaTarget, validEdition, validVersionId } from "@/modules/acquisition/saved-media-types";
import { editSavedMedia, listSavedMedia, listSavedMediaSources, listSavedMediaSourceVersions, removeSavedMedia, removeSavedMediaSource, savedMediaPackMembers, SavedMediaError, setSavedMediaDefault } from "@/modules/acquisition/saved-media-store";
import { importManualMagnet, inspectSavedMediaTorrent, saveManualMappings, searchManualMedia, suggestEpisodeMappings } from "@/modules/acquisition/saved-media-management";
import { NO_STORE } from "@/modules/http/problem";

const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
function target(value: Record<string, unknown>) {
  try { return parseMediaTarget(value); } catch (error) { throw new SavedMediaError((error as Error).message, 400); }
}
export async function GET(request: Request) {
  return admin(async () => {
    const params = new URL(request.url).searchParams;
    const mode = params.get("mode");
    if (mode === "all" || mode === "source-versions") {
      const page = Number(params.get("page") ?? 0), query = (params.get("q") ?? "").trim();
      if (!Number.isInteger(page) || page < 0 || page > 10000 || query.length > 120) throw new SavedMediaError("Invalid saved-version list request.", 400);
      if (mode === "all") return listSavedMediaSources(page, query);
      const hash = params.get("hash");
      if (!validHash(hash)) throw new SavedMediaError("Choose a valid saved torrent.", 400);
      return listSavedMediaSourceVersions(hash, page);
    }
    const torbox = new TorBoxClient();
    if (mode === "account") {
      const page = Number(params.get("page") ?? 0);
      if (!Number.isInteger(page) || page < 0 || page > 400) throw new SavedMediaError("Invalid account page.", 400);
      const query = (params.get("q") ?? "").slice(0, 150).toLowerCase();
      const downloads = (await torbox.listDownloads()).filter(download => download.hash && download.name.toLowerCase().includes(query));
      return { downloads: downloads.slice(page * 50, page * 50 + 50).map(({ id, name, size, ready, airlocked }) => ({ id, name, size, ready, airlocked })), total: downloads.length };
    }
    if (mode === "files") {
      const id = Number(params.get("torrentId"));
      if (!positive(id)) throw new SavedMediaError("Invalid torrent.", 400);
      const torrent = await inspectSavedMediaTorrent(id);
      return { torrent, ...await savedMediaPackMembers(torrent.hash), usage: await torbox.airlockUsage() };
    }
    const media = target({ mediaType: params.get("mediaType"), tvdbId: Number(params.get("tvdbId")) });
    if (mode === "search") {
      const edition = params.get("edition") ?? "unknown";
      if (!validEdition(edition)) throw new SavedMediaError("Invalid edition.", 400);
      return searchManualMedia(media, edition, undefined, params.get("refresh") === "1");
    }
    if (mode === "suggest") {
      const id = Number(params.get("torrentId"));
      if (media.mediaType !== "series" || !positive(id)) throw new SavedMediaError("Choose a show and torrent.", 400);
      return suggestEpisodeMappings(media, id);
    }
    return listSavedMedia(media);
  });
}

export async function POST(request: Request) {
  return admin(async () => {
    // Bound both declared and streamed payloads before parsing pack mappings.
    const reader = request.body?.getReader();
    if (!reader) throw new SavedMediaError("A JSON request is required.", 400);
    const chunks: Uint8Array[] = []; let bytes = 0;
    try {
      while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength;
        if (bytes > 200000) { await reader.cancel(); throw new SavedMediaError("This mapping batch is too large.", 413); } chunks.push(part.value); }
    } finally { reader.releaseLock(); }
    const merged = new Uint8Array(bytes); let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    let body: Record<string, unknown>;
    try { body = JSON.parse(new TextDecoder().decode(merged)); } catch { throw new SavedMediaError("A JSON request is required.", 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SavedMediaError("Invalid request.", 400);
    if (body.action === "import") {
      if (typeof body.magnet !== "string" || body.magnet.length > 8192) throw new SavedMediaError("Enter a valid magnet.", 400);
      return importManualMagnet(body.magnet);
    }
    if (body.action === "airlock") {
      if (!positive(body.torrentId) || typeof body.protect !== "boolean") throw new SavedMediaError("Choose a torrent and protection action.", 400);
      const download = await new TorBoxClient().setAirlocked(body.torrentId, body.protect);
      return { airlocked: download.airlocked === true, pending: download.airlockPending === true };
    }
    if (body.action === "remove-source") {
      if (!validHash(body.hash)) throw new SavedMediaError("Choose a valid saved torrent.", 400);
      await removeSavedMediaSource(body.hash); return { removed: true };
    }
    const media = target(body);
    if (body.action === "edit") {
      if (!validVersionId(body.id) || !validEdition(body.edition) || typeof body.label !== "string" || !body.label.trim() || body.label.trim().length > 120) throw new SavedMediaError("Enter a version label and valid edition.", 400);
      await editSavedMedia(media, body.id, body.label.trim(), body.edition); return { saved: true };
    }
    if (body.action === "remove") {
      if (!validVersionId(body.id)) throw new SavedMediaError("Invalid version.", 400);
      await removeSavedMedia(media, body.id); return { removed: true };
    }
    if (body.action === "default") {
      if (Object.hasOwn(body, "versionId")) {
        if (Object.hasOwn(body, "edition") || body.versionId !== null && !validVersionId(body.versionId)) throw new SavedMediaError("Choose a saved default version.", 400);
        await setSavedMediaDefault(media, null, body.versionId as string | null); return { saved: true };
      }
      if (body.edition !== null && !validEdition(body.edition)) throw new SavedMediaError("Invalid edition.", 400);
      await setSavedMediaDefault(media, body.edition); return { saved: true };
    }
    if (body.action !== "save" || !positive(body.torrentId) || !validEdition(body.edition) || typeof body.label !== "string"
      || !body.label.trim() || body.label.trim().length > 120 || typeof body.makeDefault !== "boolean" || !Array.isArray(body.mappings)
      || body.mappings.length < 1 || body.mappings.length > 500 || body.mappings.some(mapping => !mapping || typeof mapping !== "object"
        || !Number.isSafeInteger(mapping.fileId) || mapping.fileId < 0 || media.mediaType === "series" && (!Number.isInteger(mapping.season)
          || mapping.season < 0 || mapping.season > 999 || !Number.isInteger(mapping.episode) || mapping.episode < 1 || mapping.episode > 9999))) {
      throw new SavedMediaError("Review the version label, edition, and file mappings.", 400);
    }
    return { count: await saveManualMappings(media, { torrentId: body.torrentId, edition: body.edition, label: body.label.trim(),
      makeDefault: body.makeDefault, mappings: body.mappings }) };
  });
}

async function admin(action: () => Promise<unknown>) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to manage saved versions." }, { status: 401, headers: NO_STORE });
  if (!isAdmin(user)) return Response.json({ detail: "Only administrators can manage saved versions." }, { status: 403, headers: NO_STORE });
  try { return Response.json(await action(), { headers: NO_STORE }); }
  catch (error) { return Response.json({ detail: error instanceof SavedMediaError || error instanceof TorBoxClientError ? error.message : "Saved versions are temporarily unavailable." },
    { status: error instanceof SavedMediaError || error instanceof TorBoxClientError ? error.status : 503, headers: NO_STORE }); }
}
