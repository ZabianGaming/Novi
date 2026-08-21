import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";

export async function GET() {
  try {
    return Response.json({ downloads: await new TorBoxClient().listDownloads() }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_unavailable", "TorBox is currently unavailable.");
  }
}

export async function POST(request: Request) {
  let input: unknown;
  try { input = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const magnet = typeof record.magnet === "string" ? record.magnet.trim() : "";
  try {
    const job = await new TorBoxClient().createTorrent(magnet, record.cachedOnly === true);
    return Response.json(job, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_unavailable", "TorBox is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox acquisition error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } });
}
