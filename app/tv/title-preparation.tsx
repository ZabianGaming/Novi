"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createTitlePreparationLock } from "./title-preparation-lock.ts";
type Preparation = { active: string | null; claim: (key: string, cancel: () => void) => number | null; release: (token: number) => void };
const Context = createContext<Preparation | null>(null);
/** A single acquisition owner across the title and every episode row. */
export function TvTitlePreparation({ children }: { children: ReactNode }) {
  const [active,setActive] = useState<string | null>(null), current = useRef(createTitlePreparationLock());
  const claim = useCallback((key: string, cancel: () => void) => {
    const token = current.current.claim(key,cancel);if (token !== null) setActive(key);return token;
  },[]);
  const release = useCallback((token: number) => { if (current.current.release(token)) setActive(null); },[]);
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !current.current.active || document.querySelector('dialog[open],[aria-modal="true"]')) return;
      event.preventDefault(); current.current.cancel();
    };
    window.addEventListener('keydown',back);
    return () => window.removeEventListener('keydown',back);
  },[]);
  return <Context.Provider value={{active,claim,release}}>{children}</Context.Provider>;
}
export const useTvTitlePreparation = () => useContext(Context);
