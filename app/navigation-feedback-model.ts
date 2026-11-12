/** Decides whether a link click will start loading another page in this tab. */
export interface LinkClick { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }
/** `appLink`: an in-app Link, which cancels the click itself and navigates client-side. */
export interface LinkInfo { href: string; target: string; hasDownload: boolean; appLink?: boolean }

export function startsPageLoad(click: LinkClick, link: LinkInfo, current: string): boolean {
  if ((click.defaultPrevented && !link.appLink) || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if (link.hasDownload || (link.target && link.target !== "_self")) return false;
  let next: URL, here: URL;
  try { next = new URL(link.href, current); here = new URL(current); } catch { return false; }
  if (next.origin !== here.origin || !/^https?:$/.test(next.protocol)) return false;
  // API links download files or hand off to other apps; the page stays put.
  if (next.pathname.startsWith("/api/")) return false;
  // Same document with only a different fragment scrolls instead of loading.
  if (next.pathname === here.pathname && next.search === here.search && (next.hash !== "" || link.href.trim().startsWith("#"))) return false;
  // An in-app link to the page already shown does not navigate.
  if (link.appLink && next.pathname === here.pathname && next.search === here.search) return false;
  return true;
}
