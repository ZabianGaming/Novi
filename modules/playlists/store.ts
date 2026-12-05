
export type PublicPlaylistKind = "movie" | "series" | "community";
export interface PlaylistSummary { id: string; name: string; itemCount: number; containsItem: boolean; createdAt: string; updatedAt: string; isPublic?: boolean; isOwn?: boolean; description?: string; curated?: boolean; bannerUrl?: string; publicKind?: PublicPlaylistKind }
export interface PlaylistItem { mediaType: "movie" | "series"; mediaId: string; title: string; imageUrl: string | null; year: string | null; overview: string | null; addedAt: string }
export type PlaylistInput = Omit<PlaylistItem, "addedAt">;
export class PlaylistError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export function validateName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) throw new PlaylistError(400, "Playlist names must contain 1–120 characters.");
  return value.trim();
}
export function validateIdentity(value: unknown): Pick<PlaylistItem, "mediaType" | "mediaId"> {
  const row = object(value);
  if ((row.mediaType !== "movie" && row.mediaType !== "series") || typeof row.mediaId !== "string" || !/^\d{1,15}$/.test(row.mediaId) || Number(row.mediaId) < 1) throw new PlaylistError(400, "A valid movie or series ID is required.");
  return { mediaType: row.mediaType, mediaId: String(Number(row.mediaId)) };
}
export function validateItem(value: unknown): PlaylistInput {
  const row = object(value); const identity = validateIdentity(row);
  if (typeof row.title !== "string" || !row.title.trim() || row.title.trim().length > 240) throw new PlaylistError(400, "A title of 1–240 characters is required.");
  if (row.year != null && (typeof row.year !== "string" || !/^\d{4}$/.test(row.year))) throw new PlaylistError(400, "Year must have four digits.");
  if (row.overview != null && (typeof row.overview !== "string" || row.overview.length > 4000)) throw new PlaylistError(400, "Overview must contain at most 4000 characters.");
  let imageUrl: string | null = null;
  if (row.imageUrl != null) {
    try { if (typeof row.imageUrl !== "string" || row.imageUrl.length > 2048) throw new Error(); const url = new URL(row.imageUrl); if (url.protocol !== "https:" || url.username || url.password) throw new Error(); imageUrl = url.toString(); }
    catch { throw new PlaylistError(400, "Artwork must use a valid HTTPS URL."); }
  }
  return { ...identity, title: row.title.trim(), imageUrl, year: row.year as string | null ?? null, overview: row.overview as string | null ?? null };
}
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new PlaylistError(400, "A JSON object is required."); return value as Record<string, unknown>; }
export async function listPlaylists(userId: string, target?: Pick<PlaylistItem, "mediaType" | "mediaId">): Promise<PlaylistSummary[]> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudListPlaylists(userId, target ? validateIdentity(target) : undefined);
}
export async function createPlaylist(userId: string, name: unknown): Promise<PlaylistSummary> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudCreatePlaylist(userId, validateName(name));
}
export async function getPlaylist(userId: string, id: string): Promise<{ playlist: PlaylistSummary; items: PlaylistItem[] }> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudGetPlaylist(userId, id);
}
export async function renamePlaylist(userId: string, id: string, name: unknown): Promise<PlaylistSummary> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudRenamePlaylist(userId, id, validateName(name));
}
export async function deletePlaylist(userId: string, id: string): Promise<void> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudDeletePlaylist(userId, id);
}
export async function addPlaylistItem(userId: string, id: string, value: unknown): Promise<void> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudSetPlaylistItem(userId, id, validateItem(value), false);
}
export async function removePlaylistItem(userId: string, id: string, value: unknown): Promise<void> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudSetPlaylistItem(userId, id, validateIdentity(value), true);
}

export async function setPlaylistPublic(userId: string, id: string, value: unknown): Promise<PlaylistSummary> {
  if (typeof value !== "boolean") throw new PlaylistError(400, "Public visibility must be true or false.");
  return (await import("./public-cloud.ts")).cloudSetPublic(userId,id,value);
}

export async function listCommunityPlaylists(userId: string): Promise<PlaylistSummary[]> {
  return (await import("./public-cloud.ts")).cloudPublicPlaylists(userId);
}

export async function getCommunityPlaylist(userId: string, id: string): Promise<{playlist:PlaylistSummary;items:PlaylistItem[]}> {
  return (await import("./public-cloud.ts")).cloudPublicPlaylist(userId,id);
}

export async function importPlaylistItems(userId: string, values: PlaylistInput[], targetId?: string, name?: string): Promise<{playlist:PlaylistSummary;addedCount:number}> {
  if (values.length>500) throw new PlaylistError(400,"At most 500 titles can be added at once.");
  const items=values.map(validateItem); const validName=targetId ? null : validateName(name);
  return (await import("./public-cloud.ts")).cloudImportPlaylist(userId,items,targetId,validName);
}
