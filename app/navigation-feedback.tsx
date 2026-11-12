"use client";

import { useEffect } from "react";
import { startsPageLoad } from "./navigation-feedback-model";

const PENDING = "data-novi-navigating";
const TIMEOUT_MS = 15_000;

/**
 * Pages load as full documents, so Safari otherwise shows no cue between a tap
 * and the next page. Press the tapped link and show a top progress bar until
 * this page is replaced, restored from the back cache, or the load gives up.
 */
export function NavigationFeedback() {
  useEffect(() => {
    const root = document.documentElement;
    if (root.getAttribute("data-novi-tv") === "true") return;
    let link: HTMLAnchorElement | null = null;
    let timer: number | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      link?.removeAttribute(PENDING); link = null;
      root.removeAttribute(PENDING);
    };
    const click = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      // Let React and other handlers run first; they may cancel the navigation.
      window.setTimeout(() => {
        if (!startsPageLoad(event, { href: anchor.href, target: anchor.target, hasDownload: anchor.hasAttribute("download") }, window.location.href)) return;
        clear();
        link = anchor;
        anchor.setAttribute(PENDING, "");
        root.setAttribute(PENDING, "");
        timer = window.setTimeout(clear, TIMEOUT_MS);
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
