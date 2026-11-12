"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type SeasonSelection = { seasonNumber: number | null; setSeasonNumber: (season: number | null) => void };
const SeasonSelectionContext = createContext<SeasonSelection | null>(null);

/** Shares the episode list's chosen season with the title toolbar above it. */
export function SeasonSelectionProvider({ children }: { children: ReactNode }) {
  const [seasonNumber, setSeasonNumber] = useState<number | null>(null);
  const value = useMemo(() => ({ seasonNumber, setSeasonNumber }), [seasonNumber]);
  return <SeasonSelectionContext.Provider value={value}>{children}</SeasonSelectionContext.Provider>;
}

export function useSeasonSelection() { return useContext(SeasonSelectionContext); }
