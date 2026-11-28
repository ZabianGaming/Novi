import type { NormalizedIndexerResult } from "../indexers/types.ts";
import { magnetInfoHash, torrentInfoHash } from "./torrent-hash.ts";

export type TorrentSource = { magnet?: string; file?: Uint8Array; filename?: string };
type CachedCandidate = { hash: string; candidate: NormalizedIndexerResult };

/** Bound source lookups; batch cache checks and retain the existing release rank. */
export async function findCachedRelease(ranked: NormalizedIndexerResult[], resolve: (candidate: NormalizedIndexerResult) => Promise<TorrentSource>, check: (hashes: string[]) => Promise<Set<string>>, excludedHashes: ReadonlySet<string> = new Set(), limit = 1, verify?: (candidates: CachedCandidate[]) => Promise<ReadonlyMap<string, number>>) {
  const candidates = ranked.slice(0, 100);
  const entries = candidates.map((candidate) => ({ candidate, hash: magnetInfoHash(candidate.sourceUrl || ""), source: null as TorrentSource | null, failed: false }));
  const directHashes = entries.flatMap((entry) => entry.hash && !excludedHashes.has(entry.hash) ? [entry.hash] : []);
  const cached = directHashes.length ? await check(directHashes) : new Set<string>();
  const knownCachedIndex = entries.findIndex((entry) => entry.hash && !excludedHashes.has(entry.hash) && cached.has(entry.hash));
  // Direct magnets need no indexer network lookup. Limit slower torrent/page lookups.
  // Once a cache hit is known, only resolve candidates that could outrank it.
  const unresolved = entries.filter((entry, index) => !entry.hash && (limit > 1 || knownCachedIndex < 0 || index < knownCachedIndex)).slice(0, 12);
  for (let offset = 0; offset < unresolved.length; offset += 4) {
    await Promise.all(unresolved.slice(offset, offset + 4).map(async (entry) => {
      try {
        const source = await resolve(entry.candidate);
        entry.hash = source.magnet ? magnetInfoHash(source.magnet) : source.file ? await torrentInfoHash(source.file) : null;
        if (entry.hash) entry.source = source;
      } catch { /* Keep evaluating the remaining releases. */ }
      entry.failed = !entry.hash;
    }));
  }
  const hashes = unresolved.flatMap((entry) => entry.hash && !excludedHashes.has(entry.hash) ? [entry.hash] : []);
  if (hashes.length) for (const hash of await check(hashes)) cached.add(hash);
  const seen = new Set<string>();
  const cachedEntries = entries.flatMap(entry => {
    if (!entry.hash || excludedHashes.has(entry.hash) || !cached.has(entry.hash) || seen.has(entry.hash)) return [];
    seen.add(entry.hash);
    return [{ hash: entry.hash, candidate: entry.candidate, source: entry.source }];
  });
  const priorities = verify && cachedEntries.length ? await verify(cachedEntries.slice(0, 10)) : undefined;
  const verified = priorities ?? cached;
  const accepted = cachedEntries.filter(entry => verified.has(entry.hash));
  if (priorities) accepted.sort((a, b) => priorities.get(b.hash)! - priorities.get(a.hash)!);
  const selections = accepted.slice(0, Math.max(1, Math.min(3, limit)));
  const selected = selections[0];
  return { selections, selected: selected ? { candidate: selected.candidate, source: selected.source ?? await resolve(selected.candidate) } : null,
    excluded: new Set(entries.filter(entry => entry.failed || (entry.hash && (excludedHashes.has(entry.hash) || cached.has(entry.hash) && !verified.has(entry.hash)))).map(entry => entry.candidate)),
    resolved: new Map(entries.filter((entry) => entry.source).map((entry) => [entry.candidate, entry.source!])) };
}
