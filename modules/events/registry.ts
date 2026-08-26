import type { DomainEvent, EventHandler } from "./types.ts";

export const EVENT_TYPES = [
  "library-path-changed.v1", "library-item-added.v1", "library-item-updated.v1", "library-item-removed.v1",
  "media-source-changed.v1", "media-probe-completed.v1", "playback-started.v1", "playback-paused.v1",
  "playback-stopped.v1", "transcode-started.v1", "transcode-failed.v1", "task-progressed.v1", "task-completed.v1",
] as const;
export type RegisteredEventType = typeof EVENT_TYPES[number];
const known = new Set<string>(EVENT_TYPES);

export function assertRegisteredEvent(event: Pick<DomainEvent, "type" | "aggregateType" | "aggregateId" | "correlationId" | "payload">) {
  if (!known.has(event.type)) throw new TypeError(`Unregistered event type: ${event.type}`);
  if (!event.aggregateType || !event.aggregateId || !event.correlationId) throw new TypeError("Event envelope is incomplete.");
  if (event.payload === undefined) throw new TypeError("Event payload is required.");
}

export class EventRegistry {
  private readonly handlers = new Map<RegisteredEventType, Map<string, EventHandler>>();

  register<T>(type: RegisteredEventType, consumer: string, handler: EventHandler<T>) {
    if (!consumer.trim()) throw new TypeError("Event consumer name is required.");
    const consumers = this.handlers.get(type) ?? new Map<string, EventHandler>();
    if (consumers.has(consumer)) throw new Error(`Duplicate event consumer: ${consumer} for ${type}`);
    consumers.set(consumer, handler as EventHandler);
    this.handlers.set(type, consumers);
  }

  consumers(type: RegisteredEventType) { return [...(this.handlers.get(type)?.entries() ?? [])]; }
}
