const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

type Brand<Value, Name extends string> = Value & { readonly __brand: Name };

export type ItemId = Brand<string, "ItemId">;
export type SourceId = Brand<string, "SourceId">;
export type SessionId = Brand<string, "SessionId">;
export type DeviceId = Brand<string, "DeviceId">;
export type TaskRunId = Brand<string, "TaskRunId">;
export type EventId = Brand<string, "EventId">;
export type TranscodeJobId = Brand<string, "TranscodeJobId">;

export function parseOpaqueId<Name extends string>(value: unknown, label: Name): Brand<string, Name> {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new TypeError(`Invalid ${label}.`);
  return value as Brand<string, Name>;
}

export const itemId = (value: unknown) => parseOpaqueId(value, "ItemId");
export const sourceId = (value: unknown) => parseOpaqueId(value, "SourceId");
export const sessionId = (value: unknown) => parseOpaqueId(value, "SessionId");
export const deviceId = (value: unknown) => parseOpaqueId(value, "DeviceId");
export const taskRunId = (value: unknown) => parseOpaqueId(value, "TaskRunId");
export const eventId = (value: unknown) => parseOpaqueId(value, "EventId");
export const transcodeJobId = (value: unknown) => parseOpaqueId(value, "TranscodeJobId");

export function newOpaqueId<Name extends string>(prefix: string, label: Name): Brand<string, Name> {
  return parseOpaqueId(`${prefix}_${crypto.randomUUID().replaceAll("-", "")}`, label);
}
