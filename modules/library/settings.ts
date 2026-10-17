import { getRuntimeBindings } from "../runtime.ts";
import { cloudConfigurationEnabled, readServerConfiguration, writeServerConfiguration } from "../settings/server-configuration.ts";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, validateLayout, type LibraryLayout } from "./layout.ts";

export interface LibrarySettings { layout: LibraryLayout; stagingPath: string; keepDefault: "none" | "all"; concurrency: number }

export function normalizeConcurrency(value: unknown) {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(parsed)) return 2;
  return Math.min(8, Math.max(1, Math.trunc(parsed)));
}

/** Turn stored rows into settings, preferring safe defaults over throwing. */
export function parseLibrarySettings(rows: Record<string, string>): LibrarySettings {
  let layout = DEFAULT_LIBRARY_LAYOUT;
  try {
    if (rows.library_layout) {
      layout = validateLayout(JSON.parse(rows.library_layout));
      if (layout.audiobook.folder === "audiobooks" && layout.audiobook.template === "{Author}/{Title}/{Title}{ext}") layout = { ...layout, audiobook: DEFAULT_LIBRARY_LAYOUT.audiobook };
    }
  } catch { layout = DEFAULT_LIBRARY_LAYOUT; }
  return { layout, stagingPath: rows.library_staging_path?.trim() || "", keepDefault: rows.library_keep_default === "all" ? "all" : "none", concurrency: rows.library_concurrency ? normalizeConcurrency(rows.library_concurrency) : 2 };
}

export async function getLibrarySettings(): Promise<LibrarySettings> {
  const database = getRuntimeBindings().DB;
  const rows = await readServerConfiguration(database, ["library_layout", "library_staging_path", "library_keep_default", "library_concurrency"]);
  return parseLibrarySettings(Object.fromEntries(rows.map((row) => [row.key, row.value])));
}

export async function saveLibrarySettings(input: unknown): Promise<LibrarySettings> {
  const database = getRuntimeBindings().DB;
  if (!database && !cloudConfigurationEnabled()) throw new LayoutError("Server settings storage is unavailable.", 503, "settings_storage_unavailable");
  const item = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const layout = validateLayout(item.layout);
  const stagingPath = typeof item.stagingPath === "string" ? item.stagingPath.trim() : "";
  const keepDefault = item.keepDefault === "all" ? "all" : "none";
  const concurrency = normalizeConcurrency(item.concurrency);
  await writeServerConfiguration(database, { library_layout: JSON.stringify(layout), library_staging_path: stagingPath, library_keep_default: keepDefault, library_concurrency: String(concurrency) });
  return { layout, stagingPath, keepDefault, concurrency };
}
