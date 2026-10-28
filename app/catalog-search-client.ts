import type { CatalogItem } from "../modules/tvdb/client";
import type { SearchPage, SearchSort } from "../modules/discovery/search-page";

export interface CatalogSearchState {
  request: string;
  items: CatalogItem[];
  nextOffset: number | null;
  loading: boolean;
  message: string | null;
}
export const emptySearch: CatalogSearchState = { request: "", items: [], nextOffset: null, loading: false, message: null };
export function searchKey(query: string, scope: string, sort: SearchSort) { return JSON.stringify([query, scope, sort]); }

/** Own cancellation and paging independently of render timing. */
export class CatalogSearchClient {
  private state = emptySearch;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private params = new URLSearchParams();
  private failedOffset = 0;
  private readonly publish: (state: CatalogSearchState) => void;
  private readonly fetcher: typeof fetch;
  constructor(publish: (state: CatalogSearchState) => void, fetcher: typeof fetch = (...args) => fetch(...args)) {
    this.publish = publish;
    this.fetcher = fetcher;
  }

  search(query: string, scope: "all" | "movie" | "series", sort: SearchSort) {
    this.cancel();
    this.params = new URLSearchParams({ query, type: scope, sort });
    this.update({ ...emptySearch, request: searchKey(query, scope, sort), loading: query.length >= 2 });
    if (query.length >= 2) this.timer = setTimeout(() => { this.timer = null; void this.load(0); }, 300);
  }
  loadMore() {
    if (!this.state.loading && !this.state.message && this.state.nextOffset !== null) void this.load(this.state.nextOffset);
  }
  retry() { if (!this.state.loading && this.state.message) void this.load(this.failedOffset); }
  dispose() { this.cancel(); }

  private cancel() {
    this.controller?.abort();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  private update(state: CatalogSearchState) { this.state = state; this.publish(state); }
  private async load(offset: number) {
    const controller = new AbortController();
    this.controller = controller;
    this.failedOffset = offset;
    this.update({ ...this.state, loading: true, message: null });
    try {
      const params = new URLSearchParams(this.params);
      params.set("offset", String(offset));
      const response = await this.fetcher(`/api/v1/metadata/tvdb/search?${params}`, { signal: controller.signal });
      const payload = await response.json() as Partial<SearchPage> & { detail?: string };
      if (!response.ok) throw new Error(payload.detail || "Search is unavailable.");
      if (controller.signal.aborted) return;
      const items = new Map((offset ? this.state.items : []).map(item => [`${item.mediaType}:${item.tvdbId}`, item]));
      for (const item of payload.data ?? []) items.set(`${item.mediaType}:${item.tvdbId}`, item);
      const next = payload.nextOffset;
      this.update({ ...this.state, items: [...items.values()], nextOffset: typeof next === "number" && next > offset ? next : null, loading: false, message: null });
    } catch (error) {
      if (!controller.signal.aborted) this.update({ ...this.state, loading: false, message: error instanceof Error ? error.message : "Search is unavailable." });
    }
  }
}
