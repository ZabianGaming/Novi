"use client";

import { useRouter } from "next/navigation";
import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { rememberTitlePreview, type TitlePreview } from "./title-preview";
import { handlesInApp } from "./app-link-model";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  /** Card data the title page skeleton can show before the server answers. */
  preview?: TitlePreview;
};

/**
 * In-app navigation that keeps the header and bottom navigation on screen and
 * shows the destination's loading skeleton immediately.
 *
 * vinext's own <Link> cannot be used: in production builds it loads its
 * navigation module dynamically and reads a `navigateClientSide` export that
 * the bundler has renamed, so every click is cancelled and nothing navigates.
 * The app router's push() calls the same navigation directly. A plain anchor
 * keeps new-tab, modifier-click and no-JavaScript behaviour; the TV display
 * mode keeps full page loads, which its bootstrap redirects rely on. There is
 * no prefetching: catalog pages hold dozens of links, and the skeleton
 * streams within one round trip without it.
 */
export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ href, preview, onClick, children, ...rest }, ref) {
  const router = useRouter();
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!handlesInApp(event, event.currentTarget, href, window.location)) return;
    if (preview) rememberTitlePreview(href, preview);
    event.preventDefault();
    if (document.documentElement.getAttribute("data-novi-tv") === "true") window.location.assign(href);
    else router.push(href);
  }
  return <a ref={ref} href={href} onClick={click} {...rest} data-app-link="">{children}</a>;
});
