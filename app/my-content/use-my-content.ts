"use client";

import { useCallback, useEffect, useState } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import type { MyContentProgress } from "@/modules/my-content/progress";

export type MyContentData = {
  items: MyContentItem[]; collections: MyContentCollection[];
  collectionsAvailable: boolean; collectionsNeedMigration: boolean; artworkNeedsMigration: boolean;
  /** Renaming works (the video names migration has run). */
  namesAvailable: boolean; namesNeedMigration: boolean;
  /** This person's place in each video, by item ID. */
  progress: Record<string, MyContentProgress>;
};

/** Loads My Content for the three pages; `reload` refetches after an edit. */
export function useMyContent() {
  const [data, setData] = useState<MyContentData | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState({ count: 0, imports: false });
  const reload = useCallback(() => { setError(""); setRevision(({ count }) => ({ count: count + 1, imports: false })); }, []);
  const refreshImports = useCallback(() => { setError(""); setRevision(({ count }) => ({ count: count + 1, imports: true })); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/my-content${revision.imports ? "?refresh=imports" : ""}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await response.json().catch(() => null) as (Partial<MyContentData> & { detail?: string }) | null;
      if (!response.ok || !Array.isArray(body?.items)) throw new Error(body?.detail || "My Content could not be loaded.");
      if (!controller.signal.aborted) setData({
        items: body.items, collections: body.collections ?? [], collectionsAvailable: body.collectionsAvailable !== false,
        collectionsNeedMigration: body.collectionsNeedMigration === true, artworkNeedsMigration: body.artworkNeedsMigration === true,
        namesAvailable: body.namesAvailable === true, namesNeedMigration: body.namesNeedMigration === true,
        progress: body.progress && typeof body.progress === "object" ? body.progress : {},
      });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "My Content could not be loaded.");
    });
    return () => controller.abort();
  }, [revision]);
  return { data, error, reload, refreshImports };
}
