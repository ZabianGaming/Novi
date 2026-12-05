import { notFound } from "next/navigation";
import { DEFAULT_ACCOUNT } from "@/modules/accounts/model";
import { OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { CatalogHeader } from "../../catalog-header";
import { BookActions } from "../book-actions";
import styles from "../books.module.css";

export const dynamic = "force-dynamic";
export default async function BookPage({ params }: { params: Promise<{ bookId: string }> }) {
  const { bookId } = await params; if (!/^OL\d+W$/i.test(bookId)) notFound();
  let book; try { book = await new OpenLibraryClient().book(bookId); } catch { notFound(); }
  const author = book.authors[0] ?? null;
  return <div className={styles.detail}><CatalogHeader section="books" account={DEFAULT_ACCOUNT}/><main><section className={styles.detailHero}><div className={styles.detailCover}>{book.coverUrl ? <img src={book.coverUrl} alt={`Cover of ${book.title}`}/> : null}</div><div className={styles.detailCopy}><p className={styles.eyebrow}>Audiobook</p><h1>{book.title}</h1><p className={styles.byline}>by {author?.id.startsWith("OL") ? <a href={`/books/authors/${author.id}`}>{author.name}</a> : author?.name || "Unknown author"}</p><div className={styles.meta}>{book.firstPublished ? <span>First published {book.firstPublished}</span> : null}{book.isbn ? <span>ISBN {book.isbn}</span> : null}{book.publisher ? <span>{book.publisher}</span> : null}{book.language ? <span>{book.language.replace("/languages/", "").toUpperCase()}</span> : null}</div><p className={styles.description}>{book.description || "Book description is not available yet. Novi will preserve this work identity across audiobook editions and file upgrades."}</p><BookActions bookId={book.id} title={book.title} author={author?.name || "Unknown author"} authorId={author?.id.startsWith("OL") ? author.id : null} coverUrl={book.coverUrl} year={book.firstPublished === null ? null : String(book.firstPublished)}/></div></section></main></div>;
}
