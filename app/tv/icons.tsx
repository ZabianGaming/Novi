export type TvIconName = "home" | "shows" | "movies" | "list" | "search" | "settings" | "play" | "pause" | "back" | "forward" | "captions" | "audio" | "close" | "info" | "check" | "arrowLeft" | "arrowRight";
const paths: Record<TvIconName, string> = {
  home: "M3 10 12 3l9 7v11h-6v-7H9v7H3Z",
  shows: "M3 6h18v14H3ZM8 2l4 4 4-4",
  movies: "M3 4h18v17H3ZM3 10h18M8 4l-3 6M15 4l-3 6M21 4l-3 6",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1",
  search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z",
  play: "m7 3 14 9-14 9Z", pause: "M7 4v16M17 4v16",
  back: "m13 5-8 7 8 7M20 5v14", forward: "m4 5 8 7-8 7M19 5v14",
  captions: "M2 5h20v14H2ZM10 9H6v6h4M18 9h-4v6h4",
  audio: "m4 9 5-5v16l-5-5H2V9ZM14 8c3 2 3 6 0 8M17 4c6 4 6 12 0 16",
  close: "m5 5 14 14M19 5 5 19", info: "M12 11v6M12 7h.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  check: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7 12l3 3 7-7", arrowLeft: "M21 12H3m7-7-7 7 7 7", arrowRight: "M3 12h18m-7-7 7 7-7 7",
};
export function TvIcon({ name }: { name: TvIconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
