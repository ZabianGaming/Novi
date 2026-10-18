import { catalogConnection, cloudCatalogEnabled } from "../media-items/cloud-catalog.ts";
import { assertRegisteredEvent } from "./registry.ts";
import { eventId } from "../domain/ids.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";
import type { DomainEvent, EventEnvelope } from "./types.ts";

export class EventStorageError extends Error {
  readonly status = 503;
  readonly code = "event_storage_unavailable";
  constructor() { super("Supabase event storage is unavailable. Check the event migration and deployment configuration."); }
}
export function cloudEventsEnabled() {
  const mode = process.env.NOVI_EVENT_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new EventStorageError();
  if (mode === "supabase" && !cloudCatalogEnabled()) throw new EventStorageError();
  return mode === "supabase";
}
export async function eventRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.rpc(name, { p_server_id: serverId, ...args });
    if (error) throw error;
    return data as T;
  } catch { throw new EventStorageError(); }
}
export async function enqueueCloudEvent(event: DomainEvent) {
  assertRegisteredEvent(event);
  await eventRpc("novi_enqueue_event", { p_event: event });
  wakeBackgroundWork("tasks");
}
export interface ClaimedEvent extends EventEnvelope { attempts: number; claimToken: string }
export async function claimCloudEvent(): Promise<ClaimedEvent | null> {
  const row = await eventRpc<{ event: DomainEvent; attempts: number; claim_token: string } | null>("novi_claim_event");
  return row ? { ...row.event, id: eventId(row.event.id), version: Number(row.event.type.match(/\.v(\d+)$/)?.[1]), attempts: row.attempts, claimToken: row.claim_token } : null;
}
export function mutateCloudEvent(event: ClaimedEvent, action: "renew" | "consumer" | "publish" | "fail", consumer?: string) {
  // Durable errors never include provider URLs, credentials, or handler messages.
  return eventRpc<boolean>("novi_mutate_event", { p_id: event.id, p_token: event.claimToken, p_action: action, p_consumer: consumer ?? null, p_error: action === "fail" ? "Event delivery failed." : null });
}
