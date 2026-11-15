/** Saves where the viewer is in a My Content video; failures are ignored (the next save retries). */
export function saveMyContentProgress(id: string, positionSeconds: number, durationSeconds: number, ended = false) {
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
  void fetch("/api/v1/my-content/progress", {
    method: "PUT", keepalive: true, headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, positionSeconds: Math.max(0, positionSeconds), durationSeconds, ended }),
  }).catch(() => undefined);
}
