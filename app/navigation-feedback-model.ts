/** Decides whether a link click will start a full page load in this tab. */
export interface LinkClick { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }
export interface LinkInfo { href: string; target: string; hasDownload: boolean }

export function startsPageLoad(click: LinkClick, link: LinkInfo, current: string): boolean {
  if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if (link.hasDownload || (link.target && link.target !== "_self")) return false;
  let next: URL, here: URL;
  try { next = new URL(link.href, current); here = new URL(current); } catch { return false; }
  if (next.origin !== here.origin || !/^https?:$/.test(next.protocol)) return false;
  // API links download files or hand off to other apps; the page stays put.
  if (next.pathname.startsWith("/api/")) return false;
  // Same document with only a different fragment scrolls instead of loading.
  if (next.pathname === here.pathname && next.search === here.search && (next.hash !== "" || link.href.trim().startsWith("#"))) return false;
  return true;
}
