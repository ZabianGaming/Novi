import { TvPairingError, type TvPairingService } from "./tv-pairing.ts";

interface PairingHttpDependencies {
  enabled(): boolean;
  service(): TvPairingService;
  user(): Promise<{ id: string } | null>;
  bindBrowser?(pairing: { id: string; deviceSecret: string }): Promise<void>;
  exchange?(body: Record<string, unknown>, ack: boolean): Promise<unknown>;
}
const deviceOperations = new Set(["start", "status", "cancel", "redeem", "ack"]);
const operations = new Set([...deviceOperations, "lookup", "approve", "decline"]);

async function boundedJson(request: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new TvPairingError(415, "invalid_content_type", "Send a JSON request.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new TvPairingError(400, "invalid_pairing", "Missing TV sign-in request.");
  let text = "", size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2048) { await reader.cancel(); throw new TvPairingError(413, "pairing_request_too_large", "TV sign-in request is too large."); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch (error) {
    if (error instanceof TvPairingError) throw error;
    throw new TvPairingError(400, "invalid_pairing", "Invalid TV sign-in request.");
  } finally { reader.releaseLock(); }
}

export async function handleTvPairing(request: Request, operation: string, dependencies: PairingHttpDependencies) {
  const device = deviceOperations.has(operation);
  const headers: Record<string, string> = { "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
  const origin = request.headers.get("origin");
  // Device operations hold only a random device secret and never read cookies (the browser binding
  // cookie is SameSite=Strict), so any TV runtime may call them whatever origin it reports.
  // A wildcard without credentials keeps browsers from reading cookie-authenticated responses.
  if (device || operation === "capabilities") Object.assign(headers, {
    "access-control-allow-origin": "*", "access-control-allow-methods": operation === "capabilities" ? "GET, OPTIONS" : "POST, OPTIONS", "access-control-allow-headers": "Content-Type",
  });
  const reply = (value: unknown, status = 200) => Response.json(value, { status, headers });
  if (operation === "capabilities") {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    return request.method === "GET" ? reply({ enabled: dependencies.enabled() }) : reply({ code: "method_not_allowed" }, 405);
  }
  if (!operations.has(operation)) return reply({ code: "not_found" }, 404);
  if (request.method === "OPTIONS" && device) return new Response(null, { status: 204, headers });
  if (request.method !== "POST") { headers.allow = device ? "POST, OPTIONS" : "POST"; return reply({ code: "method_not_allowed" }, 405); }
  // Device requests never use cookie authority; browser-target pairing is fenced below. Phone approval always uses cookies.
  if (!device && (origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site")) {
    return reply({ code: "origin_not_permitted", detail: "Open Novi on this website to connect your TV." }, 403);
  }
  if (!dependencies.enabled()) return reply({ code: "pairing_not_ready", detail: "QR sign-in is not available yet. Use your email and password." }, 503);
  try {
    const user = device ? null : await dependencies.user();
    if (!device && !user) return reply({ code: "authentication_required", detail: "Sign in to connect your TV." }, 401);
    const body = await boundedJson(request);
    if ((operation === "start" || operation === "redeem" || operation === "ack") && body.target === "browser" &&
        (origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site")) {
      return reply({ code: "origin_not_permitted" }, 403);
    }
    if (!device && body.accountId !== user!.id) return reply({ code: "pairing_account_changed", detail: "Your account changed. Reload this page before connecting your TV." }, 409);
    const service = dependencies.service();
    // Cloudflare supplies this header; raw addresses are hashed before persistence.
    const peer = (request.headers.get("cf-connecting-ip") || "direct-unknown").slice(0, 64);
    if (operation === "start") {
      if (body.target === "browser" && await dependencies.user()) return reply({ code: "pairing_account_changed" }, 409);
      const pairing = await service.start(body.target, body.label, peer);
      if (body.target === "browser") {
        if (!dependencies.bindBrowser) throw new TvPairingError(503, "pairing_unavailable", "Phone sign-in is unavailable.");
        await dependencies.bindBrowser(pairing);
      }
      const verificationUri = new URL("/tv/connect", request.url).href;
      return reply({ ...pairing, verificationUri, verificationUriComplete: verificationUri + "#code=" + pairing.code }, 201);
    }
    if (operation === "redeem" || operation === "ack") {
      if (!dependencies.exchange) throw new TvPairingError(503, "pairing_unavailable", "Phone sign-in is unavailable.");
      return reply(await dependencies.exchange(body, operation === "ack"));
    }
    if (operation === "status" || operation === "cancel") return reply(await service.device(operation, body.id, body.deviceSecret));
    if (operation === "approve" && body.confirm !== true) return reply({ code: "confirmation_required", detail: "Confirm the code shown on your TV." }, 400);
    return reply(await service.phone(operation as "lookup" | "approve" | "decline", body.code, user!.id, peer));
  } catch (error) {
    if (error instanceof TvPairingError) {
      if (error.retryAfterSeconds) headers["retry-after"] = String(error.retryAfterSeconds);
      return reply({ code: error.code, detail: error.message }, error.status);
    }
    return reply({ code: "pairing_unavailable", detail: "TV sign-in is temporarily unavailable. Try again." }, 503);
  }
}
