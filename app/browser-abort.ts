/** Add missing abort helpers while retaining native fetch/AbortController signals. */
export function installAbortCompatibility() {
  if (typeof AbortSignal === "undefined" || typeof AbortController === "undefined") return;
  const prototype = AbortSignal.prototype;

  if (!("reason" in prototype)) {
    const reasons = new WeakMap<AbortSignal, unknown>();
    const abort = AbortController.prototype.abort;
    Object.defineProperty(prototype, "reason", { configurable: true, get(this: AbortSignal) {
      if (!this.aborted) return undefined;
      if (!reasons.has(this)) reasons.set(this, new DOMException("The operation was aborted.", "AbortError"));
      return reasons.get(this);
    } });
    Object.defineProperty(AbortController.prototype, "abort", { configurable: true, writable: true, value(this: AbortController, reason?: unknown) {
      if (!this.signal.aborted) reasons.set(this.signal, reason === undefined ? new DOMException("The operation was aborted.", "AbortError") : reason);
      abort.call(this);
    } });
  }

  if (typeof prototype.throwIfAborted !== "function") {
    Object.defineProperty(prototype, "throwIfAborted", { configurable: true, writable: true, value(this: AbortSignal) {
      if (this.aborted) throw this.reason;
    } });
  }

  if (typeof AbortSignal.timeout !== "function") {
    Object.defineProperty(AbortSignal, "timeout", { configurable: true, writable: true, value(milliseconds: number) {
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) throw new RangeError("Invalid abort timeout.");
      const controller = new AbortController();
      // Browser timers have a signed 32-bit delay. Do not overflow a long timeout
      // into an immediate abort. Timers pause naturally when the page is suspended.
      const schedule = (remaining: number) => {
        const delay = Math.min(remaining, 2_147_483_647);
        setTimeout(() => {
          if (remaining > delay) schedule(remaining - delay);
          else controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
        }, delay);
      };
      schedule(milliseconds);
      return controller.signal;
    } });
  }

  if (typeof AbortSignal.any !== "function") {
    Object.defineProperty(AbortSignal, "any", { configurable: true, writable: true, value(signals: Iterable<AbortSignal>) {
      if (!signals || typeof signals[Symbol.iterator] !== "function") throw new TypeError("Expected an iterable of abort signals.");
      const inputs = [...new Set(signals)];
      for (const signal of inputs) {
        if (!signal || typeof signal.aborted !== "boolean" || typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function") throw new TypeError("Expected abort signals.");
      }
      const controller = new AbortController();
      const pending = inputs.find(signal => signal.aborted);
      if (pending) { controller.abort(pending.reason); return controller.signal; }
      const listeners = new Map<AbortSignal, () => void>();
      const finish = (signal: AbortSignal) => {
        for (const [input, listener] of listeners) input.removeEventListener("abort", listener);
        listeners.clear();
        controller.abort(signal.reason);
      };
      for (const signal of inputs) {
        const listener = () => finish(signal);
        listeners.set(signal, listener);
        signal.addEventListener("abort", listener, { once: true });
      }
      return controller.signal;
    } });
  }
}
