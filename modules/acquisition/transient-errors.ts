import { PlaybackStorageError } from "../playback/cloud-session-store.ts";
import { PolicyStorageError } from "../settings/cloud-policy-store.ts";
import { QueueLeaseError } from "./cloud-queue.ts";
import { CatalogStorageError } from "../media-items/cloud-catalog.ts";
import { SourceStorageError } from "../media-sources/cloud-store.ts";
import { JobStorageError } from "../jobs/cloud-store.ts";
import { ConfigurationStorageError } from "../settings/server-configuration.ts";
import { VersionStorageError } from "./version-store.ts";

/** Classify trusted server errors without exposing SDK messages or credentials. */
export function acquisitionTransientFailure(error: unknown) {
  if (error instanceof QueueLeaseError) return { status: 409, code: "acquisition_queue_busy", detail: "Novi is updating the acquisition queue. Retry shortly.", retryAfter: 2 };
  if (error instanceof VersionStorageError || error instanceof PolicyStorageError || error instanceof PlaybackStorageError || error instanceof CatalogStorageError || error instanceof SourceStorageError || error instanceof JobStorageError || error instanceof ConfigurationStorageError) {
    return { status: 503, code: error.code, detail: "Acquisition storage is temporarily unavailable. Retry shortly.", retryAfter: 5 };
  }
  return null;
}
