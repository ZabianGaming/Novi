"use client";

import { useLayoutEffect } from "react";

/**
 * When hydration fails, React 19 client-renders the root and strips every
 * attribute from <html>, which drops iPad and TV layout flags until the next
 * full load. Restore any missing ones after each such render.
 */
export function DisplayAttributes() {
  useLayoutEffect(() => {
    const saved = (window as Window & { __noviDisplayAttributes?: Record<string, string> }).__noviDisplayAttributes;
    if (!saved) return;
    const root = document.documentElement;
    for (const [name, value] of Object.entries(saved)) if (!root.hasAttribute(name)) root.setAttribute(name, value);
  }, []);
  return null;
}
