"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { NoviWordmark } from "./novi-mark";
import styles from "./content-browser.module.css";

export type CatalogSection = "home" | "series" | "movie" | "books" | "browse" | "playlists";

export function CatalogHeader({ section, account, onSearch, searchDisabled = false }: { section: CatalogSection; account: UserAccount; onSearch?: () => void; searchDisabled?: boolean }) {
  const [viewer, setViewer] = useState(account);
  const [admin, setAdmin] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const watchlistHref = section === "books" ? "/books#watchlist" : section === "series" ? "/?tab=series#watchlist" : section === "movie" ? "/?tab=movie#watchlist" : "/#watchlist";

  useEffect(() => {
    void fetch("/api/v1/auth/session", { cache: "no-store" }).then((response) => response.json()).then((value) => {
      const session = value as { user?: { id: string; displayName: string; role: "owner" | "admin" | "member" } | null };
      if (!session.user) return;
      setViewer({ ...session.user, createdAt: new Date().toISOString() });
      setAdmin(session.user.role === "owner" || session.user.role === "admin");
    }).catch(() => undefined);
  }, []);

  return <>
    <header className={styles.header}>
      <a className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark size={31} id="novi-header" /></a>
      <nav className={styles.nav} aria-label="Catalog navigation">
        <a href="/" aria-current={section === "home" ? "page" : undefined}>Home</a>
        <a href="/?tab=series" aria-current={section === "series" ? "page" : undefined}>TV Shows</a>
        <a href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}>Movies</a>
        <a href="/books" aria-current={section === "books" ? "page" : undefined}>Books</a>
        <a href={watchlistHref}>My List</a>
        <a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}>Playlists</a>
        <a href="/browse" aria-current={section === "browse" ? "page" : undefined}>Browse</a>
        <a href="/#for-you">For You</a>
        {admin ? <a href="/settings">Settings</a> : null}
      </nav>
      {onSearch ? <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled}><span aria-hidden="true">{"\u2315"}</span><span>Search</span></button> : <a className={styles.searchButton} href={section === "books" ? "/books#book-search" : "/"} aria-disabled={searchDisabled || undefined}><span aria-hidden="true">{"\u2315"}</span><span>Search</span></a>}
      <a className={styles.profile} href="/account" aria-label={`${viewer.displayName} account`}><span>{viewer.displayName.slice(0, 1).toUpperCase()}</span><b>{viewer.displayName}</b></a>
    </header>
    <nav className={styles.mobileNav} aria-label="Mobile navigation">
      <a href="/" aria-current={section === "home" ? "page" : undefined}>Home</a>
      <a href="/?tab=series" aria-current={section === "series" ? "page" : undefined}>TV Shows</a>
      <a href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}>Movies</a>
      <a href="/books" aria-current={section === "books" ? "page" : undefined}>Books</a>
      <button className={styles.moreButton} type="button" onClick={() => setMoreOpen(true)} aria-expanded={moreOpen} aria-controls="mobile-more-menu">More</button>
    </nav>
    {moreOpen ? <div className={styles.mobileMenuBackdrop}><section className={styles.mobileMenu} id="mobile-more-menu" role="dialog" aria-modal="true" aria-label="More navigation"><div><strong>More</strong><button type="button" onClick={() => setMoreOpen(false)} aria-label="Close menu">Close</button></div><a href={watchlistHref}>My List</a><a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}>Playlists</a><a href="/browse">Browse all</a><a href="/#for-you">For You</a><a href="/account">Account</a>{admin ? <a href="/settings">Server settings</a> : null}</section></div> : null}
  </>;
}
