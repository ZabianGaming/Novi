import { getLocalLibraryConfiguration } from "../library/config.ts";

export type BackgroundWork = "all" | "tasks" | "acquisitions";
const attempts = new Map<BackgroundWork, number>();
const trailing = new Map<BackgroundWork, ReturnType<typeof setTimeout>>();
let reconciliationVersion = 0;
export function acquisitionReconciliationVersion() { return reconciliationVersion; }
export function requestAcquisitionReconciliation() { reconciliationVersion++; wakeBackgroundWork("acquisitions"); }

/** A hint after a durable commit. Recovery sweeps cover dropped notifications. */
export function wakeBackgroundWork(kind: BackgroundWork = "all") {
  if (process.env.NOVI_AUTH_DISABLED_FOR_TESTS === "1") return;
  const configuration = getLocalLibraryConfiguration();
  if (!configuration.configured) return;
  const now = Date.now();
  if (now - (attempts.get(kind) ?? -Infinity) < 1000) {
    if (!trailing.has(kind)) {
      const timer = setTimeout(() => { trailing.delete(kind); attempts.delete(kind); wakeBackgroundWork(kind); }, 1000);
      timer.unref?.(); trailing.set(kind, timer);
    }
    return;
  }
  attempts.set(kind, now);
  void fetch(`${configuration.url}/v1/background/wake`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(1500),
    headers: { authorization: `Bearer ${configuration.token}`, "content-type": "application/json" },
    body: JSON.stringify({ kind }),
  }).then(response => response.body?.cancel()).catch(() => { /* Durable state is retried by the safety sweep. */ });
}
