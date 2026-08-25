const API = "https://openlibrary.org";
const CACHE_TTL = 6 * 60 * 60 * 1000;
const cache = new Map<string, { expires: number; value: unknown }>();

export interface BookAuthor { id: string; name: string }
export interface BookSummary {
  id: string; title: string; authors: BookAuthor[]; firstPublished: number | null; coverUrl: string | null;
  subjects: string[]; editionCount: number; ratingsAverage: number | null; ratingsCount: number;
}
export interface BookDetail extends BookSummary {
  description: string | null; isbn: string | null; publisher: string | null; language: string | null;
}
export interface AuthorDetail { id: string; name: string; bio: string | null; photoUrl: string | null; books: BookSummary[] }

export class AudiobookMetadataError extends Error {
  constructor(message: string, readonly status = 502, readonly code = "book_metadata_unavailable") { super(message); this.name = "AudiobookMetadataError"; }
}

export class OpenLibraryClient {
  async trending(limit = 18): Promise<BookSummary[]> {
    const payload = await request<{ works?: unknown[] }>(`/trending/weekly.json?limit=${bounded(limit)}`);
    return (payload.works ?? []).flatMap(normalizeBook).slice(0, limit);
  }

  async search(query: string, limit = 30): Promise<BookSummary[]> {
    const q = query.trim(); if (q.length < 2) return [];
    const fields = "key,title,author_name,author_key,first_publish_year,cover_i,subject,edition_count,ratings_average,ratings_count,isbn,publisher,language";
    const payload = await request<{ docs?: unknown[] }>(`/search.json?q=${encodeURIComponent(q)}&lang=en&limit=${bounded(limit)}&fields=${fields}`);
    return (payload.docs ?? []).flatMap(normalizeBook).slice(0, limit);
  }

  async book(id: string): Promise<BookDetail> {
    const bookId = validBookId(id);
    const [work, found] = await Promise.all([
      request<Record<string, unknown>>(`/works/${bookId}.json`),
      this.search(`key:/works/${bookId}`, 1),
    ]);
    const summary = found[0] ?? normalizeWork(work, bookId);
    const description = textValue(work.description);
    return { ...summary, description, isbn: firstString(work.isbn_13) || firstString(work.isbn_10), publisher: firstString(work.publishers), language: firstString(work.languages) };
  }

  async author(id: string, limit = 60): Promise<AuthorDetail> {
    const authorId = validAuthorId(id);
    const [author, works] = await Promise.all([
      request<Record<string, unknown>>(`/authors/${authorId}.json`),
      request<{ entries?: unknown[] }>(`/authors/${authorId}/works.json?limit=${bounded(limit, 100)}`),
    ]);
    const name = string(author.name) || "Unknown author";
    return { id: authorId, name, bio: textValue(author.bio), photoUrl: `https://covers.openlibrary.org/a/olid/${authorId}-L.jpg?default=false`, books: (works.entries ?? []).flatMap((entry) => normalizeAuthorWork(entry, authorId, name)) };
  }

  async similar(book: BookSummary, limit = 18): Promise<BookSummary[]> {
    const subjects = book.subjects.slice(0, 3).filter((value) => value.length <= 80);
    if (!subjects.length) return [];
    const results = await this.search(subjects.map((subject) => `subject:"${subject.replace(/"/g, "")}"`).join(" OR "), Math.min(50, limit * 3));
    return results.filter((candidate) => candidate.id !== book.id).sort((a, b) => similarity(b, book) - similarity(a, book)).slice(0, limit);
  }
}

function normalizeBook(value: unknown): BookSummary[] {
  const row = record(value); const id = bookIdFrom(row.key); const title = string(row.title);
  if (!id || !title) return [];
  const names = strings(row.author_name); const ids = strings(row.author_key);
  const authors = names.map((name, index) => ({ id: validAuthorIdOrNull(ids[index]) ?? `name:${slug(name)}`, name }));
  const coverId = positive(row.cover_i);
  return [{ id, title, authors, firstPublished: positive(row.first_publish_year), coverUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg?default=false` : null, subjects: strings(row.subject).slice(0, 18), editionCount: positive(row.edition_count) ?? 0, ratingsAverage: finite(row.ratings_average), ratingsCount: positive(row.ratings_count) ?? 0 }];
}

function normalizeWork(value: Record<string, unknown>, id: string): BookSummary {
  const title = string(value.title) || "Untitled"; const covers = Array.isArray(value.covers) ? value.covers : [];
  return { id, title, authors: [], firstPublished: null, coverUrl: positive(covers[0]) ? `https://covers.openlibrary.org/b/id/${positive(covers[0])}-L.jpg?default=false` : null, subjects: strings(value.subjects).slice(0, 18), editionCount: 0, ratingsAverage: null, ratingsCount: 0 };
}

function normalizeAuthorWork(value: unknown, authorId: string, authorName: string): BookSummary[] {
  const row = record(value); const id = bookIdFrom(row.key); const title = string(row.title); if (!id || !title) return [];
  const covers = Array.isArray(row.covers) ? row.covers : [];
  return [{ id, title, authors: [{ id: authorId, name: authorName }], firstPublished: yearFromDate(string(row.first_publish_date)), coverUrl: positive(covers[0]) ? `https://covers.openlibrary.org/b/id/${positive(covers[0])}-L.jpg?default=false` : null, subjects: strings(row.subjects).slice(0, 18), editionCount: 0, ratingsAverage: null, ratingsCount: 0 }];
}

async function request<T>(path: string): Promise<T> {
  const hit = cache.get(path); if (hit && hit.expires > Date.now()) return hit.value as T;
  let response: Response;
  const contact = process.env.OPENLIBRARY_CONTACT_EMAIL?.trim();
  try { response = await fetch(`${API}${path}`, { headers: { accept: "application/json", "user-agent": `Novi/0.11 (${contact || "self-hosted media server"})` }, signal: AbortSignal.timeout(12_000) }); }
  catch { throw new AudiobookMetadataError("Open Library could not be reached."); }
  if (!response.ok) throw new AudiobookMetadataError(response.status === 404 ? "That book or author was not found." : `Open Library returned HTTP ${response.status}.`, response.status === 404 ? 404 : 502, response.status === 404 ? "book_metadata_not_found" : "book_metadata_unavailable");
  const value = await response.json() as T; cache.set(path, { expires: Date.now() + CACHE_TTL, value }); return value;
}

function validBookId(value: string) { if (!/^OL\d+W$/i.test(value)) throw new AudiobookMetadataError("A valid Open Library work ID is required.", 400, "invalid_book_id"); return value.toUpperCase(); }
function validAuthorId(value: string) { if (!/^OL\d+A$/i.test(value)) throw new AudiobookMetadataError("A valid Open Library author ID is required.", 400, "invalid_author_id"); return value.toUpperCase(); }
function validAuthorIdOrNull(value: string) { try { return validAuthorId(value); } catch { return null; } }
function bookIdFrom(value: unknown) { const match = string(value).match(/(?:\/works\/)?(OL\d+W)$/i); return match ? match[1].toUpperCase() : null; }
function record(value: unknown) { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function string(value: unknown) { return typeof value === "string" ? value.trim() : ""; }
function strings(value: unknown) { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()) : []; }
function positive(value: unknown) { const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }
function finite(value: unknown) { const parsed = Number(value); return Number.isFinite(parsed) && parsed >= 0 ? parsed : null; }
function firstString(value: unknown) { return strings(value)[0] ?? null; }
function textValue(value: unknown) { if (typeof value === "string") return value.trim() || null; const row = record(value); return string(row.value) || null; }
function yearFromDate(value: string) { const match = value.match(/\b(1[0-9]{3}|20[0-9]{2})\b/); return match ? Number(match[1]) : null; }
function bounded(value: number, maximum = 50) { return Math.min(maximum, Math.max(1, Math.trunc(value))); }
function slug(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function similarity(left: BookSummary, right: BookSummary) { const wanted = new Set(right.subjects.map(slug)); const shared = left.subjects.map(slug).filter((subject) => wanted.has(subject)).length; return shared * 1_000 + (left.ratingsAverage ?? 0) * 10 + Math.log10(left.editionCount + 1); }
