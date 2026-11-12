"use client";

import Link from "next/link";
import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { rememberTitlePreview, type TitlePreview } from "./title-preview";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  /** Card data the title page skeleton can show before the server answers. */
  preview?: TitlePreview;
};

/**
 * In-app navigation that keeps the header and bottom navigation on screen and
 * shows the destination's loading skeleton immediately. The TV display mode
 * keeps full page loads, which its bootstrap redirects rely on. Prefetching is
 * off: catalog pages hold dozens of links, and each prefetch is a server
 * request; the skeleton streams within one round trip without it.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, preview, onClick, ...rest }, ref) {
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (preview) rememberTitlePreview(href, preview);
    if (document.documentElement.getAttribute("data-novi-tv") === "true" && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      window.location.assign(href);
    }
  }
  return <Link ref={ref} href={href} prefetch={false} onClick={click} {...rest} data-app-link="" />;
});
