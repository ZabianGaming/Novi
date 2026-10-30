import { installAbortCompatibility } from "./browser-abort.ts";

/** Missing Web APIs used by playback, its progress stream and viewing history. */
export function installBrowserWebApis() {
  installAbortCompatibility();
  if (typeof Response !== "undefined" && typeof Response.json !== "function") {
    Object.defineProperty(Response, "json", { configurable: true, writable: true, value(data: unknown, init: ResponseInit = {}) {
      const body = JSON.stringify(data);
      if (body === undefined) throw new TypeError("Value cannot be serialized as JSON.");
      const headers = new Headers(init.headers);
      if (!headers.has("content-type")) headers.set("content-type", "application/json");
      return new Response(body, { ...init, headers });
    } });
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function" && typeof crypto.randomUUID !== "function") {
    Object.defineProperty(crypto, "randomUUID", { configurable: true, writable: true, value() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    } });
  }
}
