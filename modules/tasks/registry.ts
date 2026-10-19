import type { TaskDefinition } from "./types.ts";

export const DEFAULT_TASKS: ReadonlyArray<Omit<TaskDefinition, "createdAt" | "updatedAt">> = [
  { taskKey: "architecture.canonical-backfill", name: "Canonical library backfill", description: "Projects legacy media records into canonical items and sources.", defaultTrigger: { manual: true }, enabled: true, maxRuntimeSeconds: 21600, maxAttempts: 3, concurrencyGroup: "architecture" },
  { taskKey: "architecture.canonical-verify", name: "Canonical consistency", description: "Compares stored legacy assets with canonical available sources.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 300, maxAttempts: 3, concurrencyGroup: "architecture" },
  { taskKey: "acquisition.tick", name: "Acquisition queue", description: "Advances pending acquisitions.", defaultTrigger: { everySeconds: 15 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 5, concurrencyGroup: "acquisition" },
  { taskKey: "library.incremental-refresh", name: "Incremental library refresh", description: "Refreshes changed paths only.", defaultTrigger: { event: true }, enabled: true, maxRuntimeSeconds: 300, maxAttempts: 5, concurrencyGroup: "library" },
  { taskKey: "library.full-reconcile", name: "Full library reconciliation", description: "Reconciles each configured root by generation.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 21600, maxAttempts: 3, concurrencyGroup: "library" },
  { taskKey: "media.probe", name: "Media probe", description: "Reads normalized stream facts.", defaultTrigger: { event: true }, enabled: true, maxRuntimeSeconds: 300, maxAttempts: 4, concurrencyGroup: "probe" },
  { taskKey: "media.checksum", name: "Media checksum", description: "Computes deferred source fingerprints.", defaultTrigger: { deferred: true }, enabled: true, maxRuntimeSeconds: 3600, maxAttempts: 3, concurrencyGroup: "storage" },
  { taskKey: "metadata.refresh-stale", name: "Metadata refresh", description: "Refreshes stale canonical metadata.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 3600, maxAttempts: 4, concurrencyGroup: "provider" },
  { taskKey: "subtitles.refresh-missing", name: "Subtitle refresh", description: "Finds missing preferred subtitles.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 3600, maxAttempts: 4, concurrencyGroup: "provider" },
  { taskKey: "trickplay.generate", name: "Trickplay generation", description: "Builds source-keyed preview tiles.", defaultTrigger: { event: true }, enabled: true, maxRuntimeSeconds: 3600, maxAttempts: 3, concurrencyGroup: "media-background" },
  { taskKey: "playback.expire-sessions", name: "Expire playback sessions", description: "Expires stale viewer sessions.", defaultTrigger: { everySeconds: 60 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 3, concurrencyGroup: "maintenance" },
  { taskKey: "playback.clean-cache", name: "Playback cache cleanup", description: "Removes unreferenced playback artifacts.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 900, maxAttempts: 3, concurrencyGroup: "maintenance" },
  { taskKey: "playback.reconcile-transcodes", name: "Reconcile transcodes", description: "Reconciles durable transcode state with the media worker.", defaultTrigger: { everySeconds: 30 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 3, concurrencyGroup: "maintenance" },
  { taskKey: "jobs.recover-leases", name: "Recover task leases", description: "Requeues abandoned task leases.", defaultTrigger: { everySeconds: 60 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 3, concurrencyGroup: "maintenance" },
  { taskKey: "events.dispatch", name: "Dispatch events", description: "Delivers transactional outbox events to registered consumers.", defaultTrigger: { everySeconds: 5 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 8, concurrencyGroup: "events" },
  { taskKey: "activity.prune", name: "Retention maintenance", description: "Runs one bounded batch per enabled retention scope.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 300, maxAttempts: 1, concurrencyGroup: "maintenance" },
  { taskKey: "backup.create", name: "Verified server backup", description: "Creates and verifies a versioned metadata and settings backup.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 900, maxAttempts: 3, concurrencyGroup: "backup" },
];

export function taskDefinition(taskKey: string) { return DEFAULT_TASKS.find((task) => task.taskKey === taskKey) ?? null; }
