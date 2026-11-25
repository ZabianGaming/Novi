import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The Worker request's `ctx.waitUntil`, so work that need not delay the response
 * (error reports) can finish after it is sent. Absent on local servers and in tests,
 * where callers keep their bounded await.
 */
export interface RequestLifetime { waitUntil(promise: Promise<unknown>): void }
const lifetime = new AsyncLocalStorage<RequestLifetime>();

export function withRequestLifetime<T>(context: RequestLifetime, operation: () => T): T {
  return lifetime.run(context, operation);
}
export function currentRequestLifetime(): RequestLifetime | undefined {
  return lifetime.getStore();
}
