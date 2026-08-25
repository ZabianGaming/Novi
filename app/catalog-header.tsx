"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import type { UserAccount } from "@/modules/accounts/model";
import { NoviWordmark } from "./novi-mark";
import styles from "./content-browser.module.css";

export type CatalogSection = "home" | "series" | "movie" | "books" | "browse";

export function CatalogHeader({ section, account, onSearch, searchDisabled = false }: { section: CatalogSection; account: UserAccount; onSearch?: () => void; searchDisabled?: boolean }) {
  return <header className={styles.header}>
    <a className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark size={31} id="novi-header" /></a>
    <nav className={styles.nav} aria-label="Catalog navigation">
      <a href="/" aria-current={section === "home" ? "page" : undefined}>Home</a>
      <a href="/?tab=series" aria-current={section === "series" ? "page" : undefined}>TV Shows</a>
      <a href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}>Movies</a>
      <a href="/books" aria-current={section === "books" ? "page" : undefined}>Books</a>
      <a href="/browse" aria-current={section === "browse" ? "page" : undefined}>Browse</a>
      <a href="/#for-you">For You</a>
      <a href="/settings">Settings</a>
    </nav>
    {onSearch ? <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled}><span aria-hidden="true">⌕</span><span>Search</span></button> : <a className={styles.searchButton} href={section === "books" ? "/books#book-search" : "/"} aria-disabled={searchDisabled || undefined}><span aria-hidden="true">⌕</span><span>Search</span></a>}
    <a className={styles.profile} href="/settings#accounts" aria-label={`${account.displayName} profile`}><span>{account.displayName.slice(0, 1).toUpperCase()}</span><b>{account.displayName}</b></a>
  </header>;
}
