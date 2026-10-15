export interface DiagnosticActivity { id: string; severity: string; category: string; message: string; createdAt: string; detail?: unknown; }
export interface DiagnosticSession { id: string; deviceId: string; itemId: string; state: string; positionSeconds: number; failureCode: string | null; lastHeartbeatAt: string; updatedAt?: string; }
export interface DiagnosticTranscode { id: string; state: string; weight: number; subscribers: number; diagnostic: string | null; updatedAt: string; }
export interface DiagnosticEntry { id: string; timestamp: string; severity: string; source: "activity" | "session" | "transcode"; category: string; message: string; detail: unknown; }
const severityFor = (state: string, failure: unknown) => failure || ["failed", "error"].includes(state) ? "error" : ["stalled", "retry"].includes(state) ? "warning" : "info";

/** Session/job rows are latest-state snapshots, not fabricated historical events. */
export function buildDiagnosticEntries(activity: DiagnosticActivity[], sessions: DiagnosticSession[], transcodes: DiagnosticTranscode[]): DiagnosticEntry[] {
  return [
    ...activity.map(row => ({ id: `activity:${row.id}`, timestamp: row.createdAt, severity: row.severity, source: "activity" as const, category: row.category, message: row.message, detail: row.detail ?? null })),
    ...sessions.map(row => ({ id: `session:${row.id}`, timestamp: row.updatedAt ?? row.lastHeartbeatAt, severity: severityFor(row.state, row.failureCode), source: "session" as const, category: row.state, message: `${row.itemId} · device ${row.deviceId} · ${Math.round(row.positionSeconds)}s${row.failureCode ? ` · ${row.failureCode}` : ""}`, detail: row })),
    ...transcodes.map(row => ({ id: `transcode:${row.id}`, timestamp: row.updatedAt, severity: severityFor(row.state, row.state === "failed"), source: "transcode" as const, category: row.state, message: `Weight ${row.weight} · ${row.subscribers} subscribers${row.diagnostic ? ` · ${row.diagnostic}` : ""}`, detail: row })),
  ].sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp) || left.id.localeCompare(right.id));
}
export function filterDiagnosticEntries(entries: DiagnosticEntry[], filters: { query: string; severity: string; source: string }) {
  const query = filters.query.trim().toLowerCase();
  return entries.filter(entry => (filters.severity === "all" || entry.severity === filters.severity) && (filters.source === "all" || entry.source === filters.source) && (!query || JSON.stringify(entry).toLowerCase().includes(query)));
}
