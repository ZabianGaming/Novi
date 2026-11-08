import type { PlaylistInput } from "./store.ts";

export interface StarterSeriesCollection {
  id: `collection_series_${string}`;
  name: string;
  description: string;
  bannerUrl?: string;
  items: Omit<PlaylistInput, "mediaType">[];
}

/** Curated franchise lists in editorial order, using TheTVDB series IDs. */
export const starterSeriesCollections: readonly StarterSeriesCollection[] = [];
