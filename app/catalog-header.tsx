"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { NoviWordmark } from "./novi-mark";
import { MobileIcon } from "./mobile-icon";
import styles from "./content-browser.module.css";
import shell from "./mobile-shell.module.css";

export type CatalogSection = "home" | "series" | "movie" | "books" | "browse" | "playlists" | "watchlist" | "account" | "settings";

export function CatalogHeader({ section, account, onSearch, searchDisabled = false, mobileTitle }: { section: CatalogSection; account: UserAccount; onSearch?: () => void; searchDisabled?: boolean; mobileTitle?: string }) {
  const [viewer, setViewer] = useState(account);
  const [admin, setAdmin] = useState(account.role === "owner" || account.role === "admin");
  const [moreOpen, setMoreOpen] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const watchlistHref = section === "books" ? "/books#watchlist" : section === "series" ? "/?tab=series#watchlist" : section === "movie" ? "/?tab=movie#watchlist" : "/#watchlist";

  useEffect(() => {
    void fetch("/api/v1/auth/session", { cache: "no-store" }).then((response) => response.json()).then((value) => {
      const session = value as { user?: { id: string; displayName: string; role: "owner" | "admin" | "member" } | null };
      if (!session.user) return;
      setViewer({ ...session.user, createdAt: new Date().toISOString() });
      setAdmin(session.user.role === "owner" || session.user.role === "admin");
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const element = menu.current; element?.showModal();
    const previous = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { element?.close(); document.body.style.overflow = previous; };
  }, [moreOpen]);

  return <>
    <header className={`${styles.header} ${shell.header}`}>
      <a className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark size={31} id="novi-header" /></a>
      {mobileTitle ? <div className={shell.pageTitle}><a href="/" aria-label="Back to home"><MobileIcon name="back" /></a><strong role="heading" aria-level={1}>{mobileTitle}</strong></div> : null}
      <nav className={styles.nav} aria-label="Catalog navigation">
        <a href="/" aria-current={section === "home" ? "page" : undefined}>Home</a>
        <a href="/?tab=series" aria-current={section === "series" ? "page" : undefined}>TV Shows</a>
        <a href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}>Movies</a>
        <a href="/books" aria-current={section === "books" ? "page" : undefined}>Books</a>
        <a href={watchlistHref}>My List</a>
        <a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}>Playlists</a>
        <a href="/downloads">Downloads</a>
        <a href="/browse" aria-current={section === "browse" ? "page" : undefined}>Browse</a>
        <a href="/#for-you">For You</a>
        {admin ? <a href="/settings" aria-current={section === "settings" ? "page" : undefined}>Settings</a> : null}
      </nav>
      {onSearch ? <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></button> : <a className={styles.searchButton} href={section === "books" ? "/books#book-search" : "/?search=1"} aria-disabled={searchDisabled || undefined} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></a>}
      <a className={styles.profile} href="/account" aria-label={`${viewer.displayName} account`}><span>{viewer.displayName.slice(0, 1).toUpperCase()}</span><b>{viewer.displayName}</b></a>
      <button className={shell.more} type="button" aria-label="More navigation" aria-expanded={moreOpen} aria-controls="mobile-more-menu" onClick={() => setMoreOpen(true)}><MobileIcon name="more" /></button>
    </header>
    <MobileBottomNav section={section} />
    {moreOpen ? <dialog ref={menu} className={`${styles.mobileMenuBackdrop} ${shell.moreDialog}`} aria-label="More navigation" onCancel={(event) => { event.preventDefault(); setMoreOpen(false); }}><section className={styles.mobileMenu} id="mobile-more-menu"><div><strong>More</strong><button type="button" onClick={() => setMoreOpen(false)} aria-label="Close menu">Close</button></div><a href="/watchlist"><MobileIcon name="heart" />My Watchlist</a><a href="/playlists"><MobileIcon name="list" />Playlists</a><a href="/?tab=series">TV Shows</a><a href="/?tab=movie">Movies</a><a href="/browse">Browse All</a><a href="/books"><MobileIcon name="book" />Books</a><a href="/downloads"><MobileIcon name="download" />Downloads</a><a href="/offline.html"><MobileIcon name="play" />Offline Player</a><a href="/account"><MobileIcon name="user" />My Profile</a>{admin ? <a href="/settings"><MobileIcon name="settings" />Server Settings</a> : null}</section><MobileBottomNav section={section} /></dialog> : null}
  </>;
}

export function MobileBottomNav({ section }: { section: CatalogSection }) {
  return <nav className={`${styles.mobileNav} ${shell.footer}`} aria-label="Mobile navigation">
      <a href="/" aria-current={["home","series","movie","books","browse"].includes(section) ? "page" : undefined}><MobileIcon name="home" /><span>Home</span></a>
      <a href="/watchlist" aria-current={section === "watchlist" ? "page" : undefined}><MobileIcon name="heart" /><span>My Watchlist</span></a>
      <a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}><MobileIcon name="list" /><span>Playlists</span></a>
      <a href="/account" aria-current={["account","settings"].includes(section) ? "page" : undefined}><MobileIcon name="user" /><span>My Profile</span></a>
    </nav>;
}
