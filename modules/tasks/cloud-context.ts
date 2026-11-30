import { AsyncLocalStorage } from "node:async_hooks";

interface MaintenanceScope { serverId: string; signal: AbortSignal; budget: { remaining: number } }
const scope = new AsyncLocalStorage<MaintenanceScope>();

/** A shared promise may have started outside this scope; bound our wait without
 * cancelling the other request that owns it. Always remove the abort listener. */
export function waitForMaintenance<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => { signal.removeEventListener("abort", aborted); reject(signal.reason); };
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(value => { signal.removeEventListener("abort", aborted); if (signal.aborted) reject(signal.reason); else resolve(value); }, error => { signal.removeEventListener("abort", aborted); reject(error); });
    if (signal.aborted) aborted();
  });
}

export function withCloudMaintenanceScope<T>(serverId: string, signal: AbortSignal, operation: () => T) {
  return scope.run({ serverId, signal, budget: { remaining: 40 } }, operation);
}
export function withCloudTaskSignal<T>(signal: AbortSignal, operation: () => T) {
  const current = scope.getStore();
  return current ? scope.run({ ...current, signal: AbortSignal.any([current.signal, signal]) }, operation) : operation();
}

/** Covers all operational Supabase transports, including nested event consumers. */
export function maintenanceFetchOptions(serverId: string, fetcher?: typeof fetch) {
  const current = scope.getStore();
  if (!current) return fetcher ? { global: { fetch: fetcher } } : {};
  if (current.serverId !== serverId) throw new Error("Cloud maintenance target changed.");
  return { global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    current.signal.throwIfAborted();
    if (--current.budget.remaining < 0) throw new Error("Cloud maintenance request budget exhausted.");
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(10_000), ...(init?.signal ? [init.signal] : [])]);
    return (fetcher ?? fetch)(input, { ...init, signal });
  } } };
}
