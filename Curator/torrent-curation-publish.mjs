import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";

export function resolvePublishServer(target, supabaseUrl, environment, previewProfile) {
  if (!["dev", "production"].includes(target)) throw new Error("Choose --target dev or --target production.");
  if (previewProfile && new URL(previewProfile.SUPABASE_URL).origin !== supabaseUrl) {
    throw new Error("The configured Supabase project does not match the local preview profile.");
  }
  const dev = environment.NOVI_CURATION_DEV_SERVER_ID?.trim() || previewProfile?.NOVI_SERVER_ID;
  const production = environment.NOVI_PRODUCTION_SERVER_ID?.trim() || previewProfile?.NOVI_PRODUCTION_SERVER_ID;
  if (!dev || !production || dev === production || ![dev, production].every(id => /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(id))) {
    throw new Error("Configure distinct dev and production server IDs using the preview profile or NOVI_CURATION_DEV_SERVER_ID and NOVI_PRODUCTION_SERVER_ID.");
  }
  if (previewProfile && (dev !== previewProfile.NOVI_SERVER_ID || production !== previewProfile.NOVI_PRODUCTION_SERVER_ID)) {
    throw new Error("Publishing server IDs conflict with the local preview profile.");
  }
  return target === "dev" ? dev : production;
}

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
      ...(result.recheck && ids.size === 1 ? { recheck: true } : {}),
    });
  }
  return rows;
}
