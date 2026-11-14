"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { PROFILE_UPDATED_EVENT, PROFILE_UPDATED_STORAGE_KEY } from "@/modules/accounts/profile-events";
import type { UserAccount } from "@/modules/accounts/model";
import { NoviWordmark } from "./novi-mark";
import { MobileIcon } from "./mobile-icon";
import { AppLink } from "./app-link";
import styles from "./content-browser.module.css";
import shell from "./mobile-shell.module.css";
import accountMenu from "./account-menu.module.css";

export type CatalogSection = "home" | "series" | "movie" | "books" | "browse" | "playlists" | "my-content" | "watchlist" | "account" | "user-settings" | "settings";

export function CatalogHeader({ section, account, onSearch, searchDisabled = false, mobileTitle, mobileBack = { href: "/", label: "Back to home" } }: { section: CatalogSection; account: UserAccount; onSearch?: () => void; searchDisabled?: boolean; mobileTitle?: string; mobileBack?: { href: string; label: string } }) {
  const [viewer, setViewer] = useState(account);
  const [admin, setAdmin] = useState(account.role === "owner" || account.role === "admin");
  const [accountOpen, setAccountOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const accountMenuId = useId();
  const accountContainer = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);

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

  return <>
    <header data-catalog-header className={`${styles.header} ${shell.header}`}>
      <AppLink className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark size={31} id="novi-header" /></AppLink>
      {mobileTitle ? <div className={shell.pageTitle}><AppLink href={mobileBack.href} aria-label={mobileBack.label}><MobileIcon name="back" /></AppLink><strong role="heading" aria-level={1}>{mobileTitle}</strong></div> : null}
      <nav className={`${styles.nav} ${shell.desktopNav}`} aria-label="Catalog navigation">
        <AppLink href="/" aria-current={section === "home" ? "page" : undefined}>Home</AppLink>
        <AppLink href="/?tab=series" aria-current={section === "series" ? "page" : undefined}>TV Shows</AppLink>
        <AppLink href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}>Movies</AppLink>
        <AppLink href="/books" aria-current={section === "books" ? "page" : undefined}>Books</AppLink>
        <AppLink href="/watchlist" aria-current={section === "watchlist" ? "page" : undefined}>My Watchlist</AppLink>
        <AppLink href="/playlists" aria-current={section === "playlists" ? "page" : undefined}>Playlists</AppLink>
        <AppLink href="/my-content" aria-current={section === "my-content" ? "page" : undefined}>My Content</AppLink>
        <AppLink href="/browse" aria-current={section === "browse" ? "page" : undefined}>Browse</AppLink>
      </nav>
      {onSearch ? <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></button> : <AppLink className={styles.searchButton} href={section === "books" ? "/books#book-search" : "/?search=1"} aria-disabled={searchDisabled || undefined} aria-label="Search catalog"><MobileIcon name="search" /><span>Search</span></AppLink>}
      <AppLink className={`${styles.profile} ${shell.ipadProfile}`} href="/account" aria-label="My Profile" title={viewer.displayName}><span aria-hidden="true">{(Array.from(viewer.displayName)[0] || "").toUpperCase()}</span></AppLink>
      <div className={`${accountMenu.container} ${shell.accountMenu}`} ref={accountContainer}>
        <button ref={accountTrigger} className={`${styles.profile} ${accountMenu.trigger}`} type="button" aria-label={`${viewer.displayName} account options`} aria-expanded={accountOpen} aria-controls={accountMenuId} onClick={() => setAccountOpen(!accountOpen)}><span>{(Array.from(viewer.displayName)[0] || "").toUpperCase()}</span><b title={viewer.displayName}>{viewer.displayName}</b><MobileIcon name="chevron" /></button>
        {accountOpen ? <nav data-tv-focus-scope id={accountMenuId} className={accountMenu.dropdown} aria-label="Account options">
          <AppLink className={shell.phoneLink} href="/?tab=movie"><MobileIcon name="movie" />Movies</AppLink>
          <AppLink className={shell.phoneLink} href="/?tab=series"><MobileIcon name="tv" />TV Shows</AppLink>
          <AppLink className={shell.phoneLink} href="/books"><MobileIcon name="book" />Books</AppLink>
          <AppLink className={shell.phoneLink} href="/browse"><MobileIcon name="list" />Browse All</AppLink>
          <AppLink href="/account" aria-current={section === "account" ? "page" : undefined}><MobileIcon name="user" />My Profile</AppLink>
          <AppLink href="/account/settings" aria-current={section === "user-settings" ? "page" : undefined}><MobileIcon name="settings" />User Settings</AppLink>
          <AppLink href="/downloads"><MobileIcon name="download" />My Downloads</AppLink>
          <AppLink href="/my-content"><MobileIcon name="play" />My Content</AppLink>
          {admin ? <AppLink href="/settings" aria-current={section === "settings" ? "page" : undefined}><MobileIcon name="settings" />System Settings</AppLink> : null}
          <button className={accountMenu.logout} type="button" onClick={() => void logout()} disabled={loggingOut}><MobileIcon name="logout" />{loggingOut ? "Logging out…" : "Logout"}</button>
          {logoutError ? <p className={accountMenu.error} role="alert">{logoutError}</p> : null}
        </nav> : null}
      </div>
    </header>
    <MobileBottomNav section={section} />
  </>;
}

export function MobileBottomNav({ section }: { section: CatalogSection }) {
  return <nav className={`${styles.mobileNav} ${shell.footer}`} aria-label="Mobile navigation">
      <AppLink href="/" className={shell.phoneHome} aria-current={["home","series","movie","books","browse"].includes(section) ? "page" : undefined}><MobileIcon name="home" /><span>Home</span></AppLink>
      <AppLink href="/" className={shell.ipadHome} aria-current={["home","books","browse"].includes(section) ? "page" : undefined}><MobileIcon name="home" /><span>Home</span></AppLink>
      <AppLink className={shell.ipadTab} href="/?tab=movie" aria-current={section === "movie" ? "page" : undefined}><MobileIcon name="movie" /><span>Movies</span></AppLink>
      <AppLink className={shell.ipadTab} href="/?tab=series" aria-current={section === "series" ? "page" : undefined}><MobileIcon name="tv" /><span>TV Shows</span></AppLink>
      <AppLink href="/watchlist" aria-current={section === "watchlist" ? "page" : undefined}><MobileIcon name="heart" /><span>My Watchlist</span></AppLink>
      <AppLink href="/playlists" aria-current={["playlists","my-content"].includes(section) ? "page" : undefined}><MobileIcon name="list" /><span>Playlists</span></AppLink>
      <AppLink href="/account" aria-current={["account","user-settings","settings"].includes(section) ? "page" : undefined}><MobileIcon name="user" /><span>My Profile</span></AppLink>
    </nav>;
}
