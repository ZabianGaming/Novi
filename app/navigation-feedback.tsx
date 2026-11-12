"use client";

import { useEffect } from "react";
import { startsPageLoad } from "./navigation-feedback-model";

const PENDING = "data-novi-navigating";
const TIMEOUT_MS = 15_000;

/**
 * Safari otherwise shows no cue between a tap and the next page. Press the
 * tapped link and show a top progress bar until the page is replaced (or, for
 * in-app links, the URL changes and the destination's skeleton shows), the
 * page is restored from the back cache, or the load gives up.
 */
export function NavigationFeedback() {
  useEffect(() => {
    const root = document.documentElement;
    if (root.getAttribute("data-novi-tv") === "true") return;
    let link: HTMLAnchorElement | null = null;
    let timer: number | undefined;
    let watch: number | undefined;
    const clear = () => {
      window.clearTimeout(timer); window.clearInterval(watch);
      link?.removeAttribute(PENDING); link = null;
      root.removeAttribute(PENDING);
    };
    const click = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      // Let React and other handlers run first; they may cancel the navigation.
      window.setTimeout(() => {
        const appLink = anchor.hasAttribute("data-app-link");
        const from = window.location.href;
        if (!startsPageLoad(event, { href: anchor.href, target: anchor.target, hasDownload: anchor.hasAttribute("download"), appLink }, from)) return;
        clear();
        link = anchor;
        anchor.setAttribute(PENDING, "");
        root.setAttribute(PENDING, "");
        timer = window.setTimeout(clear, TIMEOUT_MS);
        if (appLink) watch = window.setInterval(() => { if (window.location.href !== from) clear(); }, 100);
      }, 0);
    };
    const shown = (event: PageTransitionEvent) => { if (event.persisted) clear(); };
    document.addEventListener("click", click);
    window.addEventListener("pageshow", shown);
    return () => {
      clear();
      document.removeEventListener("click", click);
      window.removeEventListener("pageshow", shown);
    };
  }, []);
  return <div className="noviNavigationProgress" aria-hidden="true" />;
}
