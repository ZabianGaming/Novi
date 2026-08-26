export class CircuitBreaker {
  private failures = 0; private openedUntil = 0;
  private readonly threshold: number; private readonly cooldownMs: number;
  constructor(threshold = 3, cooldownMs = 60_000) { this.threshold = threshold; this.cooldownMs = cooldownMs; }
  assertAvailable(now = Date.now()) { if (this.openedUntil > now) throw new CircuitOpenError(Math.ceil((this.openedUntil - now) / 1000)); if (this.openedUntil) { this.openedUntil = 0; this.failures = 0; } }
  success() { this.failures = 0; this.openedUntil = 0; }
  failure(now = Date.now()) { this.failures += 1; if (this.failures >= this.threshold) this.openedUntil = now + this.cooldownMs; }
  state(now = Date.now()) { return this.openedUntil > now ? "open" : this.failures ? "closed-with-failures" : "closed"; }
}
export class CircuitOpenError extends Error { readonly retryAfter: number; constructor(retryAfter: number) { super("Provider circuit is temporarily open."); this.name = "CircuitOpenError"; this.retryAfter = retryAfter; } }
