export function authenticateWorkerRequest(request, token) {
  if (!token || request.headers.authorization !== `Bearer ${token}`) return false;
  const requestId = request.headers["x-novi-request-id"];
  return request.url?.startsWith("/internal/v2/") ? typeof requestId === "string" && /^[A-Za-z0-9._:-]{8,128}$/.test(requestId) : true;
}

export async function readJsonBody(request, maximumBytes = 65_536) {
  let text = "";
  for await (const chunk of request) { text += chunk; if (Buffer.byteLength(text) > maximumBytes) throw new RequestBodyError(413, "request_too_large", "Request body is too large."); }
  try { return JSON.parse(text || "{}"); } catch { throw new RequestBodyError(400, "invalid_json", "Request body must be valid JSON."); }
}

export class RequestBodyError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export function jsonResponse(response, status, value, extra = {}) { const payload = JSON.stringify(value); response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload), "cache-control": "no-store", ...extra }); response.end(payload); }

/**
 * Find the first route matching a request. A route names `method` (string or
 * list; omitted means any) and one of `path` (exact), `prefix` or `pattern`.
 */
export function matchRoute(routes, method, pathname) {
  for (const route of routes) {
    if (route.method && !(Array.isArray(route.method) ? route.method.includes(method) : route.method === method)) continue;
    if (route.path !== undefined) { if (pathname === route.path) return { route, match: null }; continue; }
    if (route.prefix !== undefined) { if (pathname.startsWith(route.prefix)) return { route, match: null }; continue; }
    const match = route.pattern.exec(pathname);
    if (match) return { route, match };
  }
  return null;
}
