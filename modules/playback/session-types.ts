import type { DeviceId, ItemId, SessionId, SourceId, TranscodeJobId } from "../domain/ids.ts";
import type { PlaybackPlan } from "./plan-types.ts";

export const PLAYBACK_SESSION_STATES = ["created", "opening", "ready", "playing", "paused", "stopped", "completed", "failed", "expired"] as const;
export type PlaybackSessionState = typeof PLAYBACK_SESSION_STATES[number];

export interface PlaybackSession {
  id: SessionId; userId: string; deviceId: DeviceId; itemId: ItemId; sourceId: SourceId;
  plan: PlaybackPlan; sourceHandleId: string | null; transcodeJobId: TranscodeJobId | null; tokenRevision: number; state: PlaybackSessionState;
  positionSeconds: number; lastHeartbeatAt: string; createdAt: string; updatedAt: string; endedAt: string | null;
  failureCode: string | null; clientSequence: number;
}
