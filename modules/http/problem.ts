export const NO_STORE = { "cache-control": "private, no-store" } as const;
export interface ProblemOptions { title?: string; retryAfter?: number; extra?: Record<string, unknown>; cacheControl?: string; headers?: Record<string, string> }
/** RFC 9457 problem response. `code` becomes the `type` suffix and is stable API; never rename codes. */
export function problem(status: number, code: string, detail: string, options: ProblemOptions = {}) {
  const { title = "Request error", retryAfter, extra = {}, cacheControl = NO_STORE["cache-control"], headers = {} } = options;
  return Response.json({ ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}), type: `https://novi.local/problems/${code}`, title, status, detail, ...extra },
    { status, headers: { "content-type": "application/problem+json", "cache-control": cacheControl, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}), ...headers } });
}
/** Bind a title once per route file: `const problem = problemFor("Playback settings error");` */
export function problemFor(title: string) { return (status: number, code: string, detail: string, options: Omit<ProblemOptions, "title"> = {}) => problem(status, code, detail, { ...options, title }); }
export function json(value: unknown, init: ResponseInit = {}) { return Response.json(value, { ...init, headers: { ...NO_STORE, ...(init.headers as Record<string, string> | undefined ?? {}) } }); }
export function noContent(headers: Record<string, string> = {}) { return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } }); }
/** Parse a JSON body or return the caller's 400 problem. */
export async function readJson<T = unknown>(request: Request, onInvalid: () => Response): Promise<T | Response> { try { return await request.json() as T; } catch { return onInvalid(); } }
