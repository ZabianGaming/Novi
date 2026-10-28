import { recentSearches } from "./search-history.ts";

export interface SearchHistoryState { queries: string[]; loading: boolean; pending: number; message: string | null }
const endpoint = "/api/v1/search-history";

/** In-memory view only. The API supplies identity; writes never replace a list. */
export class SearchHistoryClient {
  private owner: string | null = null;
  private epoch = 0;
  private disposed = false;
  private controller?: AbortController;
  private loading: Promise<void> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();
  private state: SearchHistoryState = { queries: [], loading: true, pending: 0, message: null };
  private readonly publish: (state: SearchHistoryState) => void;
  private readonly request: typeof fetch;
  constructor(publish: (state: SearchHistoryState) => void, request: typeof fetch = (...args) => globalThis.fetch(...args)) { this.publish = publish; this.request = request; }

  load(): Promise<void> {
    this.clear(); const epoch = this.epoch; const controller = new AbortController(); this.controller = controller;
    this.emit({ loading: true });
    this.loading = (async () => {
      try {
        const response = await this.request(endpoint, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if (!response.ok) throw new Error(response.status === 401 ? "Sign in to load recent searches." : "Recent searches are unavailable. Try again.");
        const value = this.payload(await response.json());
        if (this.stale(epoch)) return;
        this.owner = value.userId; this.emit({ queries: value.queries, loading: false, message: null });
      } catch (error) {
        if (!this.stale(epoch)) this.emit({ queries: [], loading: false, message: error instanceof Error ? error.message : "Recent searches are unavailable. Try again." });
      }
    })();
    return this.loading;
  }

  remember(query: string) { return this.mutate(query, false); }
  forget(query: string) { return this.mutate(query, true); }
  async forgetAll() {
    // Remove the displayed snapshot through the existing account-checked RPC.
    // Preserve new searches from other devices and stop on failures/account changes.
    const epoch = this.epoch;
    for (const query of [...this.state.queries]) {
      if (this.stale(epoch)) break;
      await this.forget(query);
      if (this.state.message) break;
    }
  }
  clear() { this.epoch++; this.controller?.abort(); this.owner = null; this.emit({ queries: [], pending: 0, loading: false, message: null }); }
  dispose() { this.disposed = true; this.epoch++; this.controller?.abort(); }

  private mutate(value: string, remove: boolean): Promise<void> {
    const query = value.trim().slice(0, 120); if (query.length < 2 || this.disposed) return Promise.resolve();
    const epoch = this.epoch; const ownerAtClick = this.owner; const loadingAtClick = this.loading;
    this.emit({ pending: this.state.pending + 1 });
    const operation = this.writes.then(async () => {
      await loadingAtClick;
      if (this.stale(epoch)) return;
      if (!this.owner) { this.emit({ pending: Math.max(0, this.state.pending - 1) }); return; }
      const owner = ownerAtClick ?? this.owner;
      try {
        const response = await this.request(endpoint, { method: remove ? "DELETE" : "PUT", cache: "no-store", keepalive: true, signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json" }, body: JSON.stringify({ query, expectedUserId: owner }) });
        if (this.stale(epoch)) return;
        if (response.status === 401 || response.status === 409) { this.accountChanged(); return; }
        if (!response.ok) throw new Error();
        const result = this.payload(await response.json());
        if (this.stale(epoch)) return;
        if (result.userId !== owner) { this.accountChanged(); return; }
        this.emit({ queries: result.queries, message: null });
      } catch {
        if (!this.stale(epoch)) this.emit({ message: remove ? "Couldn’t remove this search. Try again." : "Couldn’t save this search. Try again." });
      } finally {
        if (!this.stale(epoch)) this.emit({ pending: Math.max(0, this.state.pending - 1) });
      }
    });
    this.writes = operation.catch(() => undefined);
    return operation;
  }

  private accountChanged() { this.clear(); this.emit({ message: "Your account changed. Reload recent searches." }); }
  private stale(epoch: number) { return this.disposed || epoch !== this.epoch; }
  private emit(patch: Partial<SearchHistoryState>) { if (!this.disposed) { this.state = { ...this.state, ...patch }; this.publish(this.state); } }
  private payload(value: unknown): { userId: string; queries: string[] } {
    const row = value as { userId?: unknown; queries?: unknown } | null;
    if (typeof row?.userId !== "string" || !row.userId || !Array.isArray(row.queries) || row.queries.length > 8 || !row.queries.every(query => typeof query === "string" && query.trim().length >= 2 && query.length <= 120)) throw new Error("Recent searches are unavailable. Try again.");
    return { userId: row.userId, queries: recentSearches(row.queries) };
  }
}
