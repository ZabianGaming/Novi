/** Speculative work only: bounded memory, no persistent credentials or media. */
export class PreparationCache<T> {
  private entries = new Map<string, { expires: number; result: Promise<T> }>();
  private active = 0;
  private ttl: number;
  private limit: number;
  private concurrency: number;
  private now: () => number;
  constructor(ttl = 120_000, limit = 40, concurrency = 2, now = Date.now) {
    this.ttl = ttl; this.limit = limit; this.concurrency = concurrency; this.now = now;
  }

  async run(key: string, load: () => Promise<T>, prepare = false, retain: (value: T) => boolean = () => true): Promise<T | null> {
    for (const [id, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(id);
    const existing = this.entries.get(key);
    if (existing) return existing.result;
    // Foreground work never queues behind unrelated speculative searches.
    if (prepare && (this.active >= this.concurrency || this.entries.size >= this.limit)) return null;
    if (!prepare && this.entries.size >= this.limit) return load();
    if (prepare) this.active++;
    const entry: { expires: number; result: Promise<T> } = { expires: Number.POSITIVE_INFINITY, result: Promise.resolve(null as T) };
    entry.result = Promise.resolve().then(load).then(value => {
      if (prepare && retain(value)) entry.expires = this.now() + this.ttl;
      else if (this.entries.get(key) === entry) this.entries.delete(key);
      return value;
    }).catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    }).finally(() => { if (prepare) this.active--; });
    this.entries.set(key, entry);
    return entry.result;
  }
}
