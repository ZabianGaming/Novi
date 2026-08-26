import type { EventId } from "../domain/ids.ts";

export interface DomainEvent<T = unknown> {
  id: EventId; type: string; occurredAt: string; aggregateType: string; aggregateId: string;
  actorUserId: string | null; audience?: "system" | "admins" | "user"; audienceUserId?: string | null; correlationId: string; payload: T;
}

export interface EventEnvelope<T = unknown> extends DomainEvent<T> { version: number }
export type EventHandler<T = unknown> = (event: EventEnvelope<T>) => Promise<void>;
