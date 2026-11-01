export interface TvdbArtwork { image?: string; thumbnail?: string; type?: number; width?: number; height?: number; language?: string; includesText?: boolean; score?: number }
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

/** Cards prefer English title artwork; hero wallpapers keep their text-free policy. */
export function selectCardArtwork(artworks: TvdbArtwork[], types: TvdbArtworkType[], mediaType: "movie" | "series") {
  const readable = (art: TvdbArtwork) => !art.language || ["eng", "en", "00"].includes(art.language.toLowerCase());
  const branded = selectBackdrop(artworks.filter(art => art.includesText === true && readable(art)), types, mediaType);
  const plain = selectBackdrop(artworks.filter(art => art.includesText !== true), types, mediaType);
  const background = branded || plain;
  const logoTypes = new Set(types.filter(type => /clear\s*logo/i.test(type.name || "") && (!type.recordType || type.recordType.toLowerCase() === mediaType)).map(type => type.id));
  const logo = artworks.filter(art => logoTypes.has(art.type) && art.image && readable(art) && (art.width || 0) >= 200 && (art.height || 0) > 0)
    .sort((a, b) => Number(!a.language || a.language === "00") - Number(!b.language || b.language === "00") || (b.score || 0) - (a.score || 0) || (b.width || 0) - (a.width || 0))[0] || null;
  return { background, includesTitle: Boolean(branded), logo, fallback: branded ? plain : null };
}
