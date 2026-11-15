import { SettingsIcon } from "./settings-icon";

export type MobileIconName = "home" | "heart" | "list" | "user" | "search" | "back" | "clock" | "download" | "settings" | "users" | "chevron" | "play" | "plus" | "book" | "close" | "logout" | "filter" | "sort" | "movie" | "tv" | "pencil" | "trash" | "check";
const paths: Record<Exclude<MobileIconName, "settings">, string> = {
  movie: "M3 4h18v16H3ZM7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4",
  pencil: "M4 20h4L19 9l-4-4L4 16Zm9-13 4 4", trash: "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3", check: "m5 12 5 5 9-10",
  tv: "M3 5h18v13H3Zm5 16h8",
  sort: "M8 4v16m-4-4 4 4 4-4M16 20V4m-4 4 4-4 4 4",
  filter: "M3 4h18l-7 8v7l-4 2v-9Z",
  logout: "M9 4H4v16h5M9 12h12m-5-5 5 5-5 5",
  home: "m3 10 9-7 9 7M5 9v12h5v-7h4v7h5V9", heart: "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1", user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2", search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1 5 6 6", back: "m15 4-8 8 8 8", clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2", download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5", users: "M10 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM1 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 1 1 0 6m-1 5a6 6 0 0 1 7 6", chevron: "m9 5 7 7-7 7", play: "m8 4 13 8-13 8Z", plus: "M12 4v16M4 12h16", book: "M12 5c-3-2-6-2-10-1v16c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v16", close: "m6 6 12 12M18 6 6 18"
};
export function MobileIcon({ name }: { name: MobileIconName }) { if (name === "settings") return <SettingsIcon />; return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>; }

export function WatchlistBookmarkIcon({ saved }: { saved: boolean }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M6 3h12v18l-6-4-6 4V3Z" /></svg>;
}
