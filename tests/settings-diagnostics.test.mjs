import assert from "node:assert/strict";
import test from "node:test";
import { buildDiagnosticEntries, filterDiagnosticEntries } from "../app/settings/diagnostics-model.ts";

const activity = [{ id: "same", severity: "warning", category: "acquisition", message: "Cached copy was removed", createdAt: "2026-10-15T10:00:00Z", detail: { retry: 1 } }];
const sessions = [{ id: "same", deviceId: "iphone", itemId: "episode-2", state: "failed", positionSeconds: 92.7, failureCode: "source_missing", lastHeartbeatAt: "2026-10-15T10:01:00Z", updatedAt: "2026-10-15T10:02:00Z" }];
const transcodes = [{ id: "same", state: "ready", weight: 1, subscribers: 2, diagnostic: "Remux completed", updatedAt: "2026-10-15T10:01:30Z" }];

test("diagnostics combines events and latest-state rows in timestamp order without ID collisions", () => {
  const entries = buildDiagnosticEntries(activity, sessions, transcodes);
  assert.deepEqual(entries.map(row => row.source), ["session", "transcode", "activity"]);
  assert.equal(new Set(entries.map(row => row.id)).size, 3);
  assert.equal(entries[0].severity, "error");
  assert.equal(entries[1].severity, "info", "a successful diagnostic message is not an error");
  assert.equal(entries[0].timestamp, sessions[0].updatedAt);
  assert.equal(entries[0].detail.positionSeconds, 92.7);
  assert.equal(buildDiagnosticEntries([], [{ ...sessions[0], updatedAt: undefined }], [])[0].timestamp, sessions[0].lastHeartbeatAt);
});

test("diagnostic search composes source/severity filters and searches structured details", () => {
  const entries = buildDiagnosticEntries(activity, sessions, transcodes);
  const filter = overrides => filterDiagnosticEntries(entries, { query: "", source: "all", severity: "all", ...overrides });
  assert.equal(filter({ query: "  IPHONE  ", severity: "error", source: "session" }).length, 1);
  assert.equal(filter({ query: "cached", severity: "warning" }).length, 1);
  assert.equal(filter({ source: "transcode", severity: "error" }).length, 0);
  assert.equal(filter({ query: "nothing" }).length, 0);
  assert.equal(filterDiagnosticEntries([], { query: "", source: "all", severity: "all" }).length, 0);
});
