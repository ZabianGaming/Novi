import { D1ActivityRepository } from "../observability/activity-repository.ts";
import { EVENT_TYPES, EventRegistry } from "./registry.ts";

export function createDefaultEventRegistry(database: D1Database) {
  const registry = new EventRegistry();
  const activity = new D1ActivityRepository(database);
  for (const type of EVENT_TYPES) {
    registry.register(type, "activity-log.v1", async (event) => {
      await activity.append({
        id: crypto.randomUUID(), severity: type.includes("failed") ? "error" : "info", category: category(type), eventType: type,
        userId: event.actorUserId, deviceId: null, itemId: event.aggregateType === "library-item" ? event.aggregateId : null,
        sessionId: event.aggregateType === "playback-session" ? event.aggregateId : null, taskRunId: event.aggregateType === "task-run" ? event.aggregateId : null,
        message: message(type), detail: { correlationId: event.correlationId }, createdAt: event.occurredAt,
      });
    });
  }
  return registry;
}

function category(type: string) { return type.split("-")[0] || "system"; }
function message(type: string) { return type.replace(/\.v\d+$/, "").replaceAll("-", " "); }
