import * as core from "../public/viewing-history-core.js";
import type { PlaybackContext } from "./playback-history";
type Context = PlaybackContext | { mediaType: "book"; bookId: string; name: string; author: string };
export interface ViewingTracker { ready: Promise<void>; observe(completed?: boolean, at?: string): void; finish(at?: string): void; measure(startedAt:string,endedAt:string):void; flush(): Promise<boolean> }
export const createViewingTracker = core.createViewingTracker as (context: Context, options?: { owner?: string | null; restart?: boolean }) => ViewingTracker;
export const flushViewingHistory = core.flushViewingHistory as (owner?: string | null) => Promise<boolean>;
export const recordManualViewing = core.recordManualViewing as (context: Context, owner?: string | null, at?: string) => void;
export const attachViewingTracker = core.attachViewingTracker as (media: HTMLMediaElement, tracker: ViewingTracker, options?: { completed?: () => boolean; finishOnEnded?: () => boolean }) => () => void;
