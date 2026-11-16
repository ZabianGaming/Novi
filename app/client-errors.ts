/**
 * Web app error reports for Settings > Diagnostics (issue #18). Reports wait in a
 * small localStorage outbox, so a crash that reloads or closes the page is sent
 * on the next visit. Noise (extension errors, aborted requests, repeats) is dropped.
 */
export interface ClientErrorReport {
  /** Must start with `web.`, e.g. `web.crash`. */
  code: string;
  category: string;
  severity: "warning" | "error";
  message: string;
  subject?: string | null;
  detail?: Record<string, unknown> | null;
}

const OUTBOX = "novi.error-outbox.v1";
const MAX_OUTBOX = 20;
/** At most this many reports per page load, and one per code+subject. */
const MAX_PER_PAGE = 10;
const IGNORED = [/ResizeObserver loop/i, /^Script error\.?$/i, /AbortError/i, /The (?:operation|user) (?:was )?aborted/i, /chrome-extension:|moz-extension:|safari-extension:/i];

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
type Send = (input: string, init: RequestInit) => Promise<Response>;
export interface ClientErrorEnvironment { storage?: Storage | null; send?: Send; deviceId?: () => string | null }

let sentThisPage = 0;
const seen = new Set<string>();
let flushing: Promise<void> | null = null;
let environment: ClientErrorEnvironment = {};

/** Tests only: reset per-page limits and swap the environment. */
export function resetClientErrorsForTests(next: ClientErrorEnvironment = {}) { sentThisPage = 0; seen.clear(); flushing = null; environment = next; }

function storage(): Storage | null {
  if (environment.storage !== undefined) return environment.storage;
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}
function readOutbox(): ClientErrorReport[] {
  try { const value = JSON.parse(storage()?.getItem(OUTBOX) || "[]"); return Array.isArray(value) ? value.slice(-MAX_OUTBOX) : []; } catch { return []; }
}
function writeOutbox(reports: ClientErrorReport[]) {
  try { storage()?.setItem(OUTBOX, JSON.stringify(reports.slice(-MAX_OUTBOX))); } catch { /* Reports are best effort. */ }
}

/** True for messages that are not Novi's problem (extensions, aborted requests, browser quirks). */
export function ignoredClientError(message: string) { return IGNORED.some(pattern => pattern.test(message)); }

/** Queues a report and tries to send the outbox. Never throws. */
export function reportClientError(report: ClientErrorReport) {
  try {
    if (!/^web\.[a-z0-9_.-]{1,75}$/.test(report.code) || ignoredClientError(report.message)) return;
    const key = `${report.code}|${report.subject ?? ""}`;
    if (seen.has(key) || sentThisPage >= MAX_PER_PAGE) return;
    seen.add(key); sentThisPage++;
    writeOutbox([...readOutbox(), { ...report, message: report.message.slice(0, 500), subject: report.subject?.slice(0, 200) ?? null }]);
    void flushClientErrors();
  } catch { /* Reporting never breaks the page. */ }
}

/** Sends queued reports (10 at a time). Kept queued when offline or signed out. */
export function flushClientErrors(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      const reports = readOutbox();
      if (!reports.length) return;
      const batch = reports.slice(0, 10);
      const send = environment.send ?? ((input, init) => fetch(input, init));
      let deviceId: string | null = null;
      try { deviceId = environment.deviceId ? environment.deviceId() : storage()?.getItem("novi-device-installation-id") ?? null; } catch { deviceId = null; }
      const response = await send("/api/v1/diagnostics/errors", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", keepalive: true,
        body: JSON.stringify({ source: "web", ...(deviceId && /^[A-Za-z0-9_-]{1,80}$/.test(deviceId) ? { deviceId } : {}), reports: batch }),
      });
      // 400 can never succeed on replay; 401/5xx stay queued for later.
      if (response.ok || response.status === 400) writeOutbox(readOutbox().slice(batch.length));
    } catch { /* Offline: try again on the next visit. */ }
    finally { flushing = null; }
  })();
  return flushing;
}

/** Window-level crash hooks. Returns a function that removes them. */
export function installClientErrorReporting(target: Pick<Window, "addEventListener" | "removeEventListener">, path: () => string = () => location.pathname) {
  const onError = (event: ErrorEvent) => {
    const message = event.message || (event.error instanceof Error ? event.error.message : "");
    if (!message) return;
    const chunk = /Loading (?:CSS )?chunk|ChunkLoadError|Failed to fetch dynamically imported module/i.test(message);
    reportClientError({ code: chunk ? "web.chunk_load_failed" : "web.crash", category: "web", severity: chunk ? "warning" : "error",
      message: chunk ? "Part of the page failed to load (often right after an update)." : message, subject: path(),
      detail: { name: event.error instanceof Error ? event.error.name : null, line: event.lineno || null, column: event.colno || null } });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason, message = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
    if (!message || (reason instanceof Error && reason.name === "AbortError")) return;
    reportClientError({ code: "web.unhandled_rejection", category: "web", severity: "error", message, subject: path(), detail: { name: reason instanceof Error ? reason.name : null } });
  };
  target.addEventListener("error", onError as EventListener);
  target.addEventListener("unhandledrejection", onRejection as EventListener);
  void flushClientErrors();
  return () => {
    target.removeEventListener("error", onError as EventListener);
    target.removeEventListener("unhandledrejection", onRejection as EventListener);
  };
}
