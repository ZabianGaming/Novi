"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useId, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { PROFILE_UPDATED_EVENT, PROFILE_UPDATED_STORAGE_KEY } from "@/modules/accounts/profile-events";
import type { UserAccount } from "@/modules/accounts/model";
import { NoviWordmark } from "./novi-mark";
import { MobileIcon } from "./mobile-icon";
import styles from "./content-browser.module.css";
import shell from "./mobile-shell.module.css";
import accountMenu from "./account-menu.module.css";

export type CatalogSection = "home" | "series" | "movie" | "books" | "browse" | "playlists" | "watchlist" | "account" | "user-settings" | "settings";

export function CatalogHeader({ section, account, onSearch, searchDisabled = false, mobileTitle }: { section: CatalogSection; account: UserAccount; onSearch?: () => void; searchDisabled?: boolean; mobileTitle?: string }) {
  const [viewer, setViewer] = useState(account);
  const [admin, setAdmin] = useState(account.role === "owner" || account.role === "admin");
  const [moreOpen, setMoreOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const accountMenuId = useId();
  const accountContainer = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true); setLogoutError("");
    try {
      const response = await fetch("/api/v1/auth/config", { cache: "no-store" });
      const configuration = await response.json() as { configured: boolean; url: string | null; publishableKey: string | null };
      if (!response.ok || !configuration.configured || !configuration.url || !configuration.publishableKey) throw new Error("Sign-out service unavailable");
      const { error } = await createBrowserClient(configuration.url, configuration.publishableKey).auth.signOut({ scope: "local" });
      if (error) throw error;
      window.location.replace("/login");
    } catch {
      setLogoutError("Could not log out. Please try again."); setLoggingOut(false);
    }
  }

  useEffect(() => {
    if (!accountOpen) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !accountContainer.current?.contains(event.target)) setAccountOpen(false);
    }
    function focusOutside(event: FocusEvent) {
      if (event.target instanceof Node && !accountContainer.current?.contains(event.target)) setAccountOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") { setAccountOpen(false); accountTrigger.current?.focus(); }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", focusOutside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", focusOutside); document.removeEventListener("keydown", escape); };
  }, [accountOpen]);

  useEffect(() => {
    let controller: AbortController | null = null;
    function refreshIdentity() {
      controller?.abort(); controller = new AbortController();
      const signal = controller.signal;
      void fetch("/api/v1/auth/session", { cache: "no-store", signal }).then((response) => response.json()).then((value) => {
        const session = value as { user?: { id: string; displayName: string; role: "owner" | "admin" | "member" } | null };
        if (signal.aborted || !session.user) return;
        setViewer({ ...session.user, createdAt: new Date().toISOString() });
        setAdmin(session.user.role === "owner" || session.user.role === "admin");
      }).catch(() => undefined);
    }
    const storageChanged = (event: StorageEvent) => { if (event.key === PROFILE_UPDATED_STORAGE_KEY) refreshIdentity(); };
    refreshIdentity();
    window.addEventListener(PROFILE_UPDATED_EVENT, refreshIdentity);
    window.addEventListener("storage", storageChanged);
    return () => { controller?.abort(); window.removeEventListener(PROFILE_UPDATED_EVENT, refreshIdentity); window.removeEventListener("storage", storageChanged); };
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
        <a href="/watchlist" aria-current={section === "watchlist" ? "page" : undefined}>My Watchlist</a>
        <a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}>Playlists</a>
        <a href="/browse" aria-current={section === "browse" ? "page" : undefined}>Browse</a>
      </nav>
      {onSearch ? <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></button> : <a className={styles.searchButton} href={section === "books" ? "/books#book-search" : "/?search=1"} aria-disabled={searchDisabled || undefined} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></a>}
      <div className={accountMenu.container} ref={accountContainer}>
        <button ref={accountTrigger} className={`${styles.profile} ${accountMenu.trigger}`} type="button" aria-label={`${viewer.displayName} account options`} aria-expanded={accountOpen} aria-controls={accountMenuId} onClick={() => setAccountOpen(!accountOpen)}><span>{(Array.from(viewer.displayName)[0] || "").toUpperCase()}</span><b title={viewer.displayName}>{viewer.displayName}</b><MobileIcon name="chevron" /></button>
        {accountOpen ? <nav data-tv-focus-scope id={accountMenuId} className={accountMenu.dropdown} aria-label="Account options">
          <a href="/account" aria-current={section === "account" ? "page" : undefined}><MobileIcon name="user" />My Profile</a>
          <a href="/account/settings" aria-current={section === "user-settings" ? "page" : undefined}><MobileIcon name="settings" />User Settings</a>
          <a href="/downloads"><MobileIcon name="download" />My Downloads</a>
          {admin ? <a href="/settings" aria-current={section === "settings" ? "page" : undefined}><MobileIcon name="settings" />System Settings</a> : null}
          <button className={accountMenu.logout} type="button" onClick={() => void logout()} disabled={loggingOut}><MobileIcon name="logout" />{loggingOut ? "Logging out…" : "Logout"}</button>
          {logoutError ? <p className={accountMenu.error} role="alert">{logoutError}</p> : null}
        </nav> : null}
      </div>
      <button className={shell.more} type="button" aria-label="More navigation" aria-expanded={moreOpen} aria-controls="mobile-more-menu" onClick={() => setMoreOpen(true)}><MobileIcon name="more" /></button>
    </header>
    <MobileBottomNav section={section} />
    {moreOpen ? <dialog ref={menu} className={`${styles.mobileMenuBackdrop} ${shell.moreDialog}`} aria-label="More navigation" onCancel={(event) => { event.preventDefault(); setMoreOpen(false); }}><section className={styles.mobileMenu} id="mobile-more-menu"><div><strong>More</strong><button type="button" onClick={() => setMoreOpen(false)} aria-label="Close menu">Close</button></div><a href="/watchlist"><MobileIcon name="heart" />My Watchlist</a><a href="/playlists"><MobileIcon name="list" />Playlists</a><a href="/?tab=series">TV Shows</a><a href="/?tab=movie">Movies</a><a href="/browse">Browse All</a><a href="/books"><MobileIcon name="book" />Books</a><a href="/account/settings" aria-current={section === "user-settings" ? "page" : undefined}><MobileIcon name="settings" />User Settings</a>
          <a href="/downloads"><MobileIcon name="download" />My Downloads</a><a href="/offline.html"><MobileIcon name="play" />Offline Player</a><a href="/account"><MobileIcon name="user" />My Profile</a>{admin ? <a href="/settings"><MobileIcon name="settings" />System Settings</a> : null}</section><MobileBottomNav section={section} /></dialog> : null}
  </>;
}

export function MobileBottomNav({ section }: { section: CatalogSection }) {
  return <nav className={`${styles.mobileNav} ${shell.footer}`} aria-label="Mobile navigation">
      <a href="/" aria-current={["home","series","movie","books","browse"].includes(section) ? "page" : undefined}><MobileIcon name="home" /><span>Home</span></a>
      <a href="/watchlist" aria-current={section === "watchlist" ? "page" : undefined}><MobileIcon name="heart" /><span>My Watchlist</span></a>
      <a href="/playlists" aria-current={section === "playlists" ? "page" : undefined}><MobileIcon name="list" /><span>Playlists</span></a>
      <a href="/account" aria-current={["account","user-settings","settings"].includes(section) ? "page" : undefined}><MobileIcon name="user" /><span>My Profile</span></a>
    </nav>;
}
