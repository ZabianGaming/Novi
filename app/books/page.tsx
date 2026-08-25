import { getNoviUser } from "@/modules/accounts/supabase-server";
import { OpenLibraryClient, type BookSummary } from "@/modules/audiobooks/metadata";
import { listFollows, listProgress } from "@/modules/audiobooks/store";
import { BooksShell } from "./book-ui";

export const dynamic = "force-dynamic";
export default async function BooksPage() {
  const client = new OpenLibraryClient(); const user = await getNoviUser(); let trending: BookSummary[] = []; let followed: BookSummary[] = []; let recommendations: BookSummary[] = []; let continuing: Array<BookSummary & { progress: number }> = [];
  try { trending = await client.trending(); } catch { /* The page remains useful through search when discovery is unavailable. */ }
  if (user) {
    const [follows, progress] = await Promise.all([listFollows(user.id), listProgress(user.id)]);
    const followedAuthors = await Promise.all(follows.slice(0, 5).map(async (value) => { try { return await client.author(String(value.authorId), 24); } catch { return null; } }));
    const read = new Set(progress.map((item) => item.bookId)); followed = followedAuthors.flatMap((author) => author?.books ?? []).filter((book, index, all) => !read.has(book.id) && all.findIndex((candidate) => candidate.id === book.id) === index).slice(0, 24);
    const recentBooks = await Promise.all(progress.slice(0, 3).map(async (item) => { try { return await client.book(item.bookId); } catch { return null; } }));
    const similar = await Promise.all(recentBooks.filter((book): book is NonNullable<typeof book> => Boolean(book)).map((book) => client.similar(book, 12).catch(() => []))); recommendations = similar.flat().filter((book, index, all) => !read.has(book.id) && all.findIndex((candidate) => candidate.id === book.id) === index).slice(0, 24);
    continuing = recentBooks.flatMap((book): Array<BookSummary & { progress: number }> => { if (!book) return []; const item = progress.find((entry) => entry.bookId === book.id); return item && !item.completed ? [{ ...book, progress: item.durationSeconds ? item.totalPositionSeconds / item.durationSeconds : 0 }] : []; });
  }
  return <BooksShell trending={trending} followed={followed} recommendations={recommendations} continuing={continuing}/>;
}
