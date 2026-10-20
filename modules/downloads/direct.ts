import { TorBoxClient, TorBoxClientError, assertBrowserSafeTorBoxUrl } from "../torbox/client.ts";

/** Resolve only a file in the configured TorBox account; never accept a media URL. */
export async function directDownload(href: unknown, client = new TorBoxClient()) {
  const match = typeof href === "string" && href.length <= 8000
    ? /^\/watch\/([0-9]+)\/([0-9]+)(?:\?[^#]*)?$/.exec(href) : null;
  if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) {
    throw new TorBoxClientError("Select a valid TorBox file for direct download.", 400, "invalid_download_source");
  }
  const torrentId = Number(match[1]), fileId = Number(match[2]);
  // Require account membership/readiness even when the streaming resolver permits
  // transient metadata failure. Never issue an unchecked caller-selected file.
  const torrent = await client.getDownload(torrentId);
  const file = torrent?.files.find(candidate => candidate.id === fileId);
  if (!torrent || !file) throw new TorBoxClientError("That TorBox file is unavailable.", 404, "torbox_file_not_found");
  if (!torrent.ready) throw new TorBoxClientError("TorBox is still preparing this file. Try again shortly.", 409, "torbox_download_not_ready");
  const source = await client.getStreamSource(torrentId, fileId);
  assertBrowserSafeTorBoxUrl(source.url);
  const fileName = Array.from(file.name.split(/[\\/]/).pop() || "TorBox-download")
    .map(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? "_" : character).join("").slice(0, 240);
  return { fileHref: source.url.href, fileName, size: file.size, delivery: "torbox-direct" as const };
}
