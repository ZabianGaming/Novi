"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { installBrowseFocus } from "./browse-focus";

export function TvSecondaryNavigation({owner,identity,children}: {owner:string;identity:string;children:ReactNode}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current) return;
    const position = installBrowseFocus(root.current,owner);
    const escape = (event:KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const details = document.activeElement?.closest("details[open]");
      if (details && root.current?.contains(details)) { event.preventDefault();details.removeAttribute("open");details.querySelector("summary")?.focus(); }
    };
    window.addEventListener("keydown",escape);
    return () => { position.dispose();window.removeEventListener("keydown",escape); };
  },[owner,identity]);
  return <div ref={root}>{children}</div>;
}
