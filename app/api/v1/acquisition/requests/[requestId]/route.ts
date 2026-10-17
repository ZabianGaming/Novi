import { AcquisitionError, progressLibraryRequest } from "@/modules/acquisition/service";
import { TorBoxClientError } from "@/modules/torbox/client";
import { acquisitionTransientFailure } from "@/modules/acquisition/transient-errors";

export async function GET(_request: Request, context: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) return problem(400, "invalid_request_id", "Request ID is invalid.");
  try { return Response.json(await progressLibraryRequest(requestId), { headers: { "cache-control": "no-store" } }); }
  catch (error) { const transient = acquisitionTransientFailure(error); if (transient) return problem(transient.status, transient.code, transient.detail, transient.retryAfter); if (error instanceof AcquisitionError || error instanceof TorBoxClientError) return problem(error.status, error.code, error.message); return problem(502, "library_import_failed", "Novi could not update the library import."); }
}
function problem(status: number, code: string, detail: string, retryAfter?: number) { return Response.json({ ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}), type: `https://novi.local/problems/${code}`, title: "Library import error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } }); }
