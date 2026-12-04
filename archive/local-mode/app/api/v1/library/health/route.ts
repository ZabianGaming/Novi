import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { json } from "@/modules/http/problem";

export async function GET() {
  if (!getLocalLibraryConfiguration().configured) return json({ provider: "local-library", state: "unconfigured" });
  try { const health = await new LocalLibraryClient().health(); return json({ provider: "local-library", state: health.state, ffprobe: health.ffprobe, ffmpeg: health.ffmpeg }); }
  catch (error) { return json({ provider: "local-library", state: "unavailable", detail: error instanceof LocalLibraryError ? error.message : "The media worker is unavailable." }, { status: 502 }); }
}
