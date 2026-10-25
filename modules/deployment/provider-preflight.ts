import { XMLParser } from "fast-xml-parser";
import { assertCloudIndexerUrl } from "../indexers/network-policy.ts";
import type { IndexerConfiguration } from "../indexers/types.ts";

interface Finding { id: string; state: "disabled" | "local_only_or_unsafe" | "not_probed" | "reachable" | "denied" | "rate_limited" | "unreachable" | "invalid_caps"; origin?: string; wallMs?: number; httpStatus?: number }

/** Read-only, explicit caps probes. No searches, torrent submissions, links or
 * provider response/error text enter this report. Never call on a timer. */
export async function indexerCloudPreflight(indexers: IndexerConfiguration[], probe = false, fetcher: typeof fetch = fetch): Promise<Finding[]> {
  const results: Finding[] = [];
  // Bounded even if a saved configuration contains many endpoints.
  for (const indexer of indexers.slice(0, 10)) {
    const row: Finding = { id: indexer.id, state: "not_probed" }; results.push(row);
    if (!indexer.enabled) { row.state = "disabled"; continue; }
    let url: URL;
    try { url = assertCloudIndexerUrl(indexer.baseUrl); row.origin = url.origin; }
    catch { row.state = "local_only_or_unsafe"; continue; }
    if (!probe) continue;
    url.searchParams.set("t", "caps"); url.searchParams.set("apikey", indexer.apiKey);
    const start = performance.now();
    try {
      const response = await fetcher(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5000), headers: { accept: "application/xml, text/xml" } });
      row.httpStatus = response.status;
      if (!response.ok) { await response.body?.cancel(); row.state = response.status === 429 ? "rate_limited" : response.status === 401 || response.status === 403 || response.status >= 300 && response.status < 400 ? "denied" : "unreachable"; continue; }
      const reader = response.body?.getReader();
      if (!reader) { row.state = "invalid_caps"; continue; }
      const chunks: Uint8Array[] = []; let length = 0;
      try {
        while (true) { const { value, done } = await reader.read(); if (done) break; length += value.byteLength; if (length > 65_536) throw new Error("Caps response too large"); chunks.push(value); }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const bytes = new Uint8Array(length); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      const parsed = new XMLParser({ ignoreAttributes: false }).parse(new TextDecoder().decode(bytes));
      row.state = parsed && typeof parsed === "object" && parsed.caps && typeof parsed.caps === "object" && !parsed.error ? "reachable" : "invalid_caps";
    } catch { row.state = "unreachable"; }
    finally { row.wallMs = Math.round(performance.now() - start); }
  }
  return results;
}
