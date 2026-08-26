"use client";

import { useEffect, useRef, useState } from "react";
import type { BookSummary } from "@/modules/audiobooks/metadata";
import { DEFAULT_ACCOUNT, type UserAccount } from "@/modules/accounts/model";
import { CatalogHeader } from "../catalog-header";
import styles from "./books.module.css";

export function BooksShell({ trending, followed, recommendations, continuing, watchlist, follows }: { trending: BookSummary[]; followed: BookSummary[]; recommendations: BookSummary[]; continuing: Array<BookSummary & { progress: number }>; watchlist: BookSummary[]; follows: Array<{ authorId: string; authorName: string; followedAt: string }> }) {
  const [account] = useState<UserAccount>(DEFAULT_ACCOUNT); const [query, setQuery] = useState(""); const [results, setResults] = useState<BookSummary[] | null>(null); const [busy, setBusy] = useState(false);
  async function search(event?: React.FormEvent) { event?.preventDefault(); if (query.trim().length < 2) return; setBusy(true); try { const response = await fetch(`/api/v1/audiobooks/search?q=${encodeURIComponent(query)}`); const payload = await response.json() as { items?: BookSummary[] }; setResults(payload.items ?? []); } finally { setBusy(false); } }
  return <div className={styles.page}><CatalogHeader section="books" account={account} onSearch={() => document.getElementById("book-search")?.focus()} /><main className={styles.main}>
    <section className={styles.hero}><div><p className={styles.eyebrow}>Novi Books</p><h1>Every story, in your ears.</h1><p>Discover audiobooks, follow authors, keep a synchronized listening place, and move through chapters with a player designed for long-form audio.</p></div><form className={styles.search} onSubmit={search}><input id="book-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search books or authors" aria-label="Search books or authors"/><button disabled={busy}>{busy ? "Searching…" : "Search"}</button></form></section>
    {results ? <BookSection title={`Results for “${query}”`} subtitle={`${results.length} matching books`} books={results} grid /> : null}
    {continuing.length ? <BookSection title="Continue Listening" subtitle="Your place is synchronized across signed-in devices." books={continuing} /> : null}
    <BookSection id="watchlist" title="My Book Watchlist" subtitle="Audiobooks you starred to save for later." books={watchlist} empty="Star a book on its details page and it will appear here." />
    <BookSection title="Trending Books" subtitle="Books readers are actively saving and reading this week." books={trending} />
    <BookSection title="Books from Authors You Follow" subtitle="Unread books from authors you chose to follow." books={followed} empty="Follow an author from a book or author page and their unread books will appear here." />
    <FollowedAuthors initialItems={follows} />
    <BookSection title="For You" subtitle="Similar to books in your listening history." books={recommendations} empty="Your recommendations will appear after you start listening." />
  </main></div>;
}

export function BookSection({ id, title, subtitle, books, empty, grid = false }: { id?: string; title: string; subtitle: string; books: Array<BookSummary & { progress?: number }>; empty?: string; grid?: boolean }) {
  const rail = useRef<HTMLDivElement>(null); const [edges, setEdges] = useState({ start: true, end: false });
  function update() { const el = rail.current; if (el) setEdges({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 }); }
  useEffect(() => { update(); const observer = new ResizeObserver(update); if (rail.current) observer.observe(rail.current); return () => observer.disconnect(); }, [books]);
  return <section className={styles.section} id={id}><div className={styles.sectionHead}><div><h2>{title}</h2><p>{subtitle}</p></div></div>{books.length ? grid ? <div className={styles.grid}>{books.map((book) => <BookCard key={book.id} book={book}/>)}</div> : <div className={styles.railShell}><button className={`${styles.railButton} ${styles.previous}`} disabled={edges.start} onClick={() => rail.current?.scrollBy({ left: -700, behavior: "smooth" })} aria-label={`Scroll ${title} left`}>‹</button><div className={styles.rail} ref={rail} onScroll={update}>{books.map((book) => <BookCard key={book.id} book={book}/>)}</div><button className={`${styles.railButton} ${styles.next}`} disabled={edges.end} onClick={() => rail.current?.scrollBy({ left: 700, behavior: "smooth" })} aria-label={`Scroll ${title} right`}>›</button></div> : <div className={styles.empty}>{empty || "No books are available in this section yet."}</div>}</section>;
}

export function BookCard({ book }: { book: BookSummary & { progress?: number } }) { return <article className={styles.card}><a href={`/books/${book.id}`}><div className={styles.cover}>{book.coverUrl ? <img src={book.coverUrl} alt="" loading="lazy"/> : <span className={styles.placeholder}>{book.title.slice(0,1)}</span>}</div><h3>{book.title}</h3><p>{book.authors.map((author) => author.name).join(", ") || "Unknown author"}{book.firstPublished ? ` · ${book.firstPublished}` : ""}</p>{typeof book.progress === "number" ? <div className={styles.progress}><span style={{ width: `${Math.min(100, Math.max(0, book.progress * 100))}%` }}/></div> : null}</a></article>; }

function FollowedAuthors({ initialItems }: { initialItems: Array<{ authorId: string; authorName: string; followedAt: string }> }) {
  const [items, setItems] = useState(initialItems); const [busy, setBusy] = useState<string | null>(null);
  async function unfollow(item: (typeof items)[number]) { setBusy(item.authorId); const response = await fetch("/api/v1/audiobooks/follows", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ authorId: item.authorId, authorName: item.authorName, followed: false }) }); if (response.ok) setItems((current) => current.filter((candidate) => candidate.authorId !== item.authorId)); setBusy(null); }
  return <section className={styles.section} id="followed-authors"><div className={styles.sectionHead}><div><h2>Authors I Follow</h2><p>View author pages or remove authors from your feed.</p></div><span>{items.length} authors</span></div>{items.length ? <div className={styles.authorManager}>{items.map((item) => <div key={item.authorId}><a href={`/books/authors/${item.authorId}`}><span>{item.authorName.slice(0, 1)}</span><strong>{item.authorName}</strong></a><button type="button" disabled={busy === item.authorId} onClick={() => void unfollow(item)}>{busy === item.authorId ? "Removing…" : "Unfollow"}</button></div>)}</div> : <div className={styles.empty}>Authors you follow will appear here.</div>}</section>;
}
