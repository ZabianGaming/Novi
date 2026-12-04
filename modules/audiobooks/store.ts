
export interface ListeningProgress { resumeGeneration?:number;bookId: string; title: string; author: string; coverUrl: string | null; assetId: string | null; chapterIndex: number; positionSeconds: number; totalPositionSeconds: number; durationSeconds: number; playbackRate: number; completed: boolean; updatedAt: string }

export async function listFollows(userId: string) {
  return (await import("./cloud-store.ts")).listCloudFollows(userId);
}

export async function setFollow(userId: string, authorId: string, authorName: string, followed: boolean) {
  return (await import("./cloud-store.ts")).setCloudFollow(userId, authorId, authorName, followed);
}

export async function listProgress(userId: string, bookId?: string | null): Promise<ListeningProgress[]> {
  return (await import("./cloud-store.ts")).listCloudListeningProgress(userId, bookId);
}

export async function saveProgress(userId: string, value: unknown) {
  const item = validProgress(value); if (!item) throw Object.assign(new Error("The listening progress record is invalid."), {status:400});
  const incoming = value as Record<string, unknown>;
  if(incoming.resumeGeneration!==undefined&&(!Number.isSafeInteger(incoming.resumeGeneration)||Number(incoming.resumeGeneration)<0))throw Object.assign(new Error("Invalid resume generation."),{status:400});
  if (incoming.updatedAt != null && (typeof incoming.updatedAt !== "string" || !Number.isFinite(Date.parse(incoming.updatedAt)))) throw Object.assign(new Error("The listening progress timestamp is invalid."), {status:400});
  const updatedAt = typeof incoming.updatedAt === "string" ? new Date(incoming.updatedAt).toISOString() : new Date().toISOString();
  return (await import("./cloud-store.ts")).saveCloudListeningProgress(userId, {...item, assetId:null, updatedAt,...(incoming.resumeGeneration!==undefined?{resumeGeneration:Number(incoming.resumeGeneration)}:{})});
}

export async function listBookmarks(userId: string, bookId: string) { return (await import("./cloud-store.ts")).listCloudBookmarks(userId, bookId); }
export async function addBookmark(userId: string, bookId: string, chapterIndex: number, positionSeconds: number, note: string) { return (await import("./cloud-store.ts")).addCloudBookmark(userId, bookId, chapterIndex, positionSeconds, note); }

function validProgress(value: unknown) { const row = value && typeof value === "object" ? value as Record<string, unknown> : {}; const bookId = text(row.bookId, 40); const title = text(row.title, 240); const author = text(row.author, 240); const chapterIndex = integer(row.chapterIndex); const positionSeconds = number(row.positionSeconds); const totalPositionSeconds = number(row.totalPositionSeconds); const durationSeconds = number(row.durationSeconds); const playbackRate = number(row.playbackRate); if (!bookId || !/^OL\d+W$/i.test(bookId) || !title || !author || chapterIndex === null || positionSeconds === null || totalPositionSeconds === null || durationSeconds === null || playbackRate === null || playbackRate < .5 || playbackRate > 2) return null; return { bookId: bookId.toUpperCase(), title, author, coverUrl: https(row.coverUrl), assetId: typeof row.assetId === "string" && /^[a-f0-9-]{36}$/i.test(row.assetId) ? row.assetId : null, chapterIndex, positionSeconds, totalPositionSeconds, durationSeconds, playbackRate, completed: row.completed === true }; }
function text(value: unknown, max: number) { return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null; }
function number(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function integer(value: unknown) { return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null; }
function https(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
