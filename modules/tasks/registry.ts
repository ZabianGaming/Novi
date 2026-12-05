import type { TaskDefinition } from "./types.ts";

export const DEFAULT_TASKS: ReadonlyArray<Omit<TaskDefinition, "createdAt" | "updatedAt">> = [
  { taskKey: "playback.expire-sessions", name: "Expire playback sessions", description: "Expires stale viewer sessions.", defaultTrigger: { everySeconds: 60 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 3, concurrencyGroup: "maintenance" },
  { taskKey: "events.dispatch", name: "Dispatch events", description: "Delivers transactional outbox events to registered consumers.", defaultTrigger: { everySeconds: 5 }, enabled: true, maxRuntimeSeconds: 60, maxAttempts: 8, concurrencyGroup: "events" },
  { taskKey: "activity.prune", name: "Retention maintenance", description: "Runs one bounded batch per enabled retention scope.", defaultTrigger: { everySeconds: 43200 }, enabled: true, maxRuntimeSeconds: 300, maxAttempts: 1, concurrencyGroup: "maintenance" },
];

export function taskDefinition(taskKey: string) { return DEFAULT_TASKS.find((task) => task.taskKey === taskKey) ?? null; }
