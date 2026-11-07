import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";

export function publishRows(target, result, run) {
  const rows = [];
  for (const pick of result.selections) {
    const movie = target.media_type === "movie";
    if (magnetInfoHash(pick.magnet) !== pick.hash) throw new Error("Scan result has an invalid magnet.");
    if (!movie && !pick.coverage?.length) continue; // Earlier snapshots recorded only TVDB episode IDs.
    const scope = movie || pick.scope === "show" ? 0 : pick.scope.startsWith("season:")
      ? Number(pick.scope.split(":")[1]) * 10000 : pick.coverage[0];
    const ids = new Set([target.tvdb_id, ...(movie ? pick.collectionMembers ?? [] : [])]);
    const size = Math.round(pick.size);
    for (const id of ids) rows.push({
      media_type: target.media_type, tvdb_id: id, scope, coverage: movie ? [] : pick.coverage,
      hash: pick.hash, magnet: pick.magnet, title: pick.title.slice(0, 500), size: Number.isSafeInteger(size) && size > 0 ? size : null,
      preset: run.preset, score: pick.score + (movie && ids.size > 1 ? 1000 + ids.size : 0), observed_at: result.asOf ?? run.asOf,
    });
  }
  return rows;
}
