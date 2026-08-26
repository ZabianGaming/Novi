import { CircuitBreaker } from "./circuit-breaker.ts";
import { validateDestination, type NetworkPolicy } from "./policy.ts";

export class ProviderNetworkClient {
  private active = 0; private readonly waiters: Array<() => void> = []; private readonly breaker: CircuitBreaker;
  readonly policy: NetworkPolicy; private readonly fetcher: typeof fetch;
  constructor(policy: NetworkPolicy, fetcher: typeof fetch = fetch) { this.policy = policy; this.fetcher = fetcher; this.breaker = new CircuitBreaker(); }
  async fetch(value: string | URL, init: RequestInit = {}) {
    const url = validateDestination(value, this.policy); this.breaker.assertAvailable(); const release = await this.acquire();
    try {
      let attempt = 0;
      while (true) {
        try { const response = await this.fetcher(url, { ...init, redirect: "manual", signal: combinedSignal(init.signal, this.policy.timeoutMs) }); if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error("Provider redirect was blocked and must be revalidated explicitly."); } if (response.status >= 500 && attempt < this.policy.retries && ["GET", "HEAD"].includes(init.method || "GET")) { attempt += 1; await response.body?.cancel(); continue; } const length = Number(response.headers.get("content-length")); if (Number.isFinite(length) && length > this.policy.maximumResponseBytes) { await response.body?.cancel(); throw new Error("Provider response exceeded its size limit."); } this.breaker.success(); return response; }
        catch (error) { if (attempt < this.policy.retries && ["GET", "HEAD"].includes(init.method || "GET")) { attempt += 1; continue; } this.breaker.failure(); throw error; }
      }
    } finally { release(); }
  }
  state() { return this.breaker.state(); }
  private async acquire() { if (this.active >= this.policy.concurrency) await new Promise<void>((resolve) => this.waiters.push(resolve)); this.active += 1; let done = false; return () => { if (done) return; done = true; this.active -= 1; this.waiters.shift()?.(); }; }
}
function combinedSignal(signal: AbortSignal | null | undefined, timeoutMs: number) { const timeout = AbortSignal.timeout(timeoutMs); return signal ? AbortSignal.any([signal, timeout]) : timeout; }
