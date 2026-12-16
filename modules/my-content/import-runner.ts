import { youtubeVideoId } from "../network/youtube.ts";
import { TorBoxClientError, type TorBoxClient } from "../torbox/client.ts";
import { CollectionConflictError, CollectionInputError, CollectionStorageError, type changeCollectionItems } from "./collections.ts";
import { isMyContentVideo } from "./library.ts";
import type { ImportBatch, ImportStore } from "./import-store.ts";

interface Steps {
  run<T extends Rpc.Serializable<T>>(name: string, action: () => Promise<T>): Promise<T>;
  sleep(name: string, seconds: number): Promise<void>;
}

interface Dependencies {
  store: ImportStore;
  torbox(): Promise<Pick<TorBoxClient, "listWebDownloads" | "getWebDownload" | "createWebDownload" | "setWebAirlocked" | "webDownloadMayBeQueued">>;
  changeCollectionItems: typeof changeCollectionItems;
}

const pollSeconds = [5, 10, 20, 45, 90];
const reservationGrace = 30 * 60_000;
const retryable = (error: unknown) => error instanceof TorBoxClientError && (error.status === 429 || error.status >= 500) && error.code !== "torbox_auth_failed" && error.code !== "torbox_not_configured";
const cooldown = (error: unknown) => error instanceof TorBoxClientError ? Math.min(error.retryAfter ?? 0, 3600) : 0;

async function poll(steps: Steps, label: string, action: (attempt: number) => Promise<boolean>) {
  let transportFailures = 0;
  for (let attempt = 0; attempt <= pollSeconds.length; attempt++) {
    const result = await steps.run(`${label} ${attempt + 1}`, async () => {
      try { return { ready: await action(attempt), delay: 0, unavailable: false }; }
      catch (error) {
        if (!retryable(error)) throw error;
        return { ready: false, delay: cooldown(error), unavailable: error instanceof TorBoxClientError && error.code === "torbox_unavailable" };
      }
    });
    if (result.ready) return true;
    transportFailures = result.unavailable ? transportFailures + 1 : 0;
    if (transportFailures >= 3) throw new Error("The Workflow could not reach TorBox.");
    if (attempt < pollSeconds.length) await steps.sleep(`Wait for ${label} ${attempt + 1}`, Math.max(pollSeconds[attempt], result.delay));
  }
  return false;
}

export async function runImportBatch(batch: ImportBatch, steps: Steps, dependencies: Dependencies) {
  const { id, provider_scope: scope, video_ids: videoIds, collection_ids: collectionIds, save_to_airlock: saveToAirLock } = batch;
  const { store, torbox, changeCollectionItems } = dependencies;

  const findDownloads = async () => {
    const downloads = await (await torbox()).listWebDownloads();
    const existing: Record<string, number[]> = {};
    for (const download of downloads) {
      const videoId = download.sourceUrl && youtubeVideoId(new URL(download.sourceUrl));
      if (videoId && videoIds.includes(videoId)) (existing[videoId] ??= []).push(download.id);
    }
    return existing;
  };
  // One durable read replaces concurrent copies of the account listing. Later
  // attempts read it again only when reconciling a video without a provider ID.
  const initialDownloads = await steps.run("Check TorBox for existing downloads", async () => {
    try { return await findDownloads(); }
    catch (error) { if (retryable(error)) return null; throw error; }
  });

  await Promise.all(videoIds.map(async videoId => {
    const done = await steps.run(`${videoId} start`, async () => {
      const item = await store.item(id, videoId);
      if (item.state === "complete") return true;
      await store.update(id, videoId, { state: item.file_id === null ? "downloading" : "finishing", error: null });
      return false;
    });
    if (done) return;

    try {
      const ready = await poll(steps, `${videoId} download`, async attempt => {
        const item = await store.item(id, videoId);
        if (item.file_id !== null) return true;
        const client = await torbox();
        const source = item.web_id === null ? await store.source(scope, videoId) : null;
        let webId = item.web_id ?? source?.web_id ?? null;
        if (webId === null) {
          const matches = ((attempt === 0 && !source ? initialDownloads : null) ?? await findDownloads())[videoId] ?? [];
          if (matches.length > 1) return false;
          if (matches.length === 1) {
            webId = matches[0];
            await store.recordSource(scope, videoId, webId);
          } else {
            const reservation = crypto.randomUUID();
            if (source) {
              // Only explicit retries can replace an aged hold, after fresh
              // checks of both provider lists and a compare-and-swap in storage.
              const reservedAt = Date.parse(source.reserved_at);
              if (batch.attempt <= 1 || !(Date.now() - reservedAt >= reservationGrace) || await client.webDownloadMayBeQueued(videoId)) return false;
              if (!await store.reclaimSource(scope, videoId, source.reservation, reservation)) return false;
            } else if (!await store.reserve(scope, videoId, reservation)) return false;
            try { webId = (await client.createWebDownload(`https://www.youtube.com/watch?v=${videoId}`)).webId; }
            catch (error) {
              // A timeout, an interrupted response or a duplicate can still mean TorBox has the video.
              if (!(error instanceof TorBoxClientError)) throw error;
              if ((error.status >= 400 && error.status < 500 && error.status !== 409 && error.status !== 408) || error.code === "torbox_auth_failed" || error.code === "torbox_not_configured") {
                await store.releaseSource(scope, videoId, reservation);
                if (error.status === 429) throw error;
                await store.update(id, videoId, { state: "failed", error: "TorBox rejected this video or needs to be reconfigured." });
                return true;
              }
            }
            if (webId === null) return false;
            await store.recordSource(scope, videoId, webId);
          }
        }
        await store.update(id, videoId, { web_id: webId });
        const download = await client.getWebDownload(webId);
        if (!download?.ready || !download.files.length) return false;
        const sourceVideoId = download.sourceUrl ? youtubeVideoId(new URL(download.sourceUrl)) : null;
        if (sourceVideoId && sourceVideoId !== videoId) {
          await store.update(id, videoId, { state: "failed", error: "TorBox returned a different video for this download." });
          return true;
        }
        const videos = download.files.filter(isMyContentVideo);
        if (videos.length !== 1) {
          await store.update(id, videoId, { state: "failed", error: "TorBox did not return exactly one video file." });
          return true;
        }
        await store.update(id, videoId, { state: "finishing", file_id: videos[0].id });
        return true;
      });
      if (!ready) {
        await steps.run(`${videoId} download incomplete`, async () => {
          await store.update(id, videoId, { state: "failed", error: "A ready, unambiguous TorBox download could not be confirmed. Retry to check again." });
          return null;
        });
        return;
      }

      const canFinish = await steps.run(`${videoId} check file`, async () => (await store.item(id, videoId)).file_id !== null);
      if (!canFinish) return;

      async function save() {
        if (!saveToAirLock) return true;
        return poll(steps, `${videoId} AirLock`, async () => {
          const item = await store.item(id, videoId);
          if (item.airlock === "saved" || item.web_id === null) return true;
          const client = await torbox();
          if (item.airlock === "pending") {
            const confirmed = (await client.listWebDownloads()).some(download => download.id === item.web_id && download.airlocked);
            if (confirmed) await store.update(id, videoId, { airlock: "saved" });
            return confirmed;
          }
          await store.update(id, videoId, { airlock: "pending" });
          try {
            const download = await client.setWebAirlocked(item.web_id, true);
            if (download.airlockPending || !download.airlocked) return false;
            await store.update(id, videoId, { airlock: "saved" });
            return true;
          } catch (error) {
            if (!(error instanceof TorBoxClientError)) throw error;
            // These results are definitive. For an uncertain edit, leave it pending and check TorBox again.
            if (error.status === 429 || error.code === "airlock_not_ready") {
              await store.update(id, videoId, { airlock: "none" });
              if (error.status === 429) throw error;
              return false;
            }
            if (retryable(error)) return false;
            await store.update(id, videoId, { airlock: "failed" });
            return true;
          }
        });
      }

      async function addToCollections() {
        for (let index = 0; index < collectionIds.length; index += 5) {
          await steps.run(`${videoId} collections ${index + 1}`, async () => {
            const item = await store.item(id, videoId);
            if (item.web_id === null || item.file_id === null) return null;
            const ref = { kind: "web" as const, id: item.web_id, fileId: item.file_id };
            const collections = { ...item.collections };
            for (const collectionId of collectionIds.slice(index, index + 5)) {
              if (collections[collectionId] === "added") continue;
              try {
                const changed = await changeCollectionItems(collectionId, [ref], []);
                collections[collectionId] = changed ? "added" : "missing";
              } catch (error) {
                if (!(error instanceof CollectionInputError || error instanceof CollectionConflictError || error instanceof CollectionStorageError)) throw error;
                collections[collectionId] = "failed";
              }
              await store.update(id, videoId, { collections });
            }
            return null;
          });
        }
      }

      // Finish each destination independently so one failure cannot block the others.
      await Promise.allSettled([save(), addToCollections()]);
      await steps.run(`${videoId} finish`, async () => {
        const item = await store.item(id, videoId);
        const complete = (!saveToAirLock || item.airlock === "saved") && collectionIds.every(collectionId => item.collections[collectionId] === "added");
        await store.update(id, videoId, { state: complete ? "complete" : "failed", error: complete ? null : "Some destinations could not be confirmed. Retry to check or finish them." });
        return null;
      });
    } catch {
      await steps.run(`${videoId} failed`, async () => {
        await store.update(id, videoId, { state: "failed", error: "The import could not finish. Retry to resume from where it stopped." });
        return null;
      });
    }
  }));
}
