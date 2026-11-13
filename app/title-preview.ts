/**
 * What a tapped card already knows about a title, shown by the title page
 * skeleton until the server answers. Kept in memory for in-app navigation and
 * in sessionStorage for full page loads.
 */
export interface TitlePreview { name: string; imageUrl: string | null; year: string | null; mediaType: "series" | "movie" }

const STORAGE_KEY = "novi:title-preview";
const listeners = new Set<() => void>();
interface Entry { path: string; preview: TitlePreview }
let current: Entry | null = null;

/** Title page path for a link, or null when the link is not a title page. */
export function titlePreviewPath(href: string, base = "http://localhost/"): string | null {
  try {
    const url = new URL(href, base);
    return /^\/title\/(?:series|movie)\/\d+$/.test(url.pathname) ? url.pathname : null;
  } catch { return null; }
}

export function rememberTitlePreview(href: string, preview: TitlePreview) {
  const path = titlePreviewPath(href, typeof window === "undefined" ? undefined : window.location.href);
  if (!path) return;
  current = { path, preview };
  try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch { /* Memory copy still serves in-app navigation. */ }
  for (const listener of listeners) listener();
}

export function readTitlePreview(path: string | null | undefined): TitlePreview | null {
  if (!path) return null;
  if (!current && typeof window !== "undefined") {
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || "null") as Entry | null;
      if (stored && typeof stored.path === "string" && stored.preview && typeof stored.preview.name === "string") current = stored;
    } catch { /* Ignore unreadable storage. */ }
  }
  return current?.path === path ? current.preview : null;
}

export function subscribeTitlePreview(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
