import type { DomainEvent, EventHandler } from "./types.ts";
import { assertRegisteredEvent } from "./registry.ts";

export class InMemoryEventBus {
  private readonly observers = new Map<string, Set<EventHandler>>();

  subscribe<T>(type: string, handler: EventHandler<T>) {
    const handlers = this.observers.get(type) ?? new Set<EventHandler>();
    handlers.add(handler as EventHandler);
    this.observers.set(type, handlers);
    return () => handlers.delete(handler as EventHandler);
  }

  async publish(event: DomainEvent) {
    assertRegisteredEvent(event);
    const version = Number(event.type.match(/\.v(\d+)$/)?.[1] ?? 0);
    await Promise.allSettled([...(this.observers.get(event.type) ?? [])].map((handler) => handler({ ...event, version })));
  }
}
