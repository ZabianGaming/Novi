import { notFound } from "next/navigation";
import { DEFAULT_ACCOUNT } from "@/modules/accounts/model";
import { OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { CatalogHeader } from "../../../catalog-header";
import { BookSection } from "../../book-ui";
import { AuthorFollow } from "./author-follow";
import styles from "../../books.module.css";

export const dynamic = "force-dynamic";
export default async function AuthorPage({ params }: { params: Promise<{ authorId: string }> }) { const { authorId } = await params; if (!/^OL\d+A$/i.test(authorId)) notFound(); let author; try { author = await new OpenLibraryClient().author(authorId); } catch { notFound(); } return <div className={styles.page}><CatalogHeader section="books" account={DEFAULT_ACCOUNT}/><main className={styles.main}><section className={styles.authorHero}><div className={styles.authorPhoto}>{author.photoUrl ? <img src={author.photoUrl} alt=""/> : null}</div><div><p className={styles.eyebrow}>Author</p><h1>{author.name}</h1>{author.bio ? <p>{author.bio}</p> : null}<AuthorFollow authorId={author.id} authorName={author.name}/></div></section><BookSection title={`Books by ${author.name}`} subtitle={`${author.books.length} works in this catalog`} books={author.books} grid/></main></div>; }
