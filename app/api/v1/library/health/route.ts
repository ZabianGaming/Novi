import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { getLocalLibraryConfiguration } from "@/modules/library/config";

export async function GET() {
  if (!getLocalLibraryConfiguration().configured) return Response.json({ provider: "local-library", state: "unconfigured" }, { headers: { "cache-control": "no-store" } });
  try { const health = await new LocalLibraryClient().health(); return Response.json({ provider: "local-library", state: health.state, ffprobe: health.ffprobe, ffmpeg: health.ffmpeg }, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return Response.json({ provider: "local-library", state: "unavailable", detail: error instanceof LocalLibraryError ? error.message : "The media worker is unavailable." }, { status: 502, headers: { "cache-control": "no-store" } }); }
}
