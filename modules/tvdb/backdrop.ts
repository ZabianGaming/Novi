export interface TvdbArtwork { image?: string; type?: number; width?: number; height?: number; language?: string; includesText?: boolean; score?: number }
export interface TvdbArtworkType { id?: number; name?: string; recordType?: string }

/** Backgrounds only: never stretch a poster, banner, thumbnail or transparent logo. */
export function selectBackdrop(artworks: TvdbArtwork[], types: TvdbArtworkType[], mediaType: "movie" | "series") {
  const backgroundTypes = new Set(types.filter((type) => /background/i.test(type.name || "") && (!type.recordType || type.recordType.toLowerCase() === mediaType)).map((type) => type.id));
  const candidates = artworks.filter((art) => {
    const ratio = (art.width || 0) / (art.height || 1);
    return backgroundTypes.has(art.type) && art.image && (art.width || 0) >= 1280 && (art.height || 0) >= 720 && ratio >= 1.5 && ratio <= 2.1;
  });
  candidates.sort((a, b) => Number(a.includesText === true) - Number(b.includesText === true)
    || Number(Boolean(a.language && a.language !== "eng")) - Number(Boolean(b.language && b.language !== "eng"))
    || (b.width || 0) - (a.width || 0) || (b.score || 0) - (a.score || 0));
  return candidates[0] || null;
}
