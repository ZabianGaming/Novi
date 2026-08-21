import { getTorBoxConfiguration } from "./config";

const TORBOX_API_ROOT = "https://api.torbox.app/v1/api";
interface TorBoxResponse { success?: boolean; error?: string | null; detail?: string; data?: Record<string, unknown> | null; }

export interface TorBoxJob { state: "submitted"; jobId: string | null; detail: string; }

export class TorBoxClientError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "TorBoxClientError";
  }
}

export class TorBoxClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async health(): Promise<{ state: "connected" }> {
    await this.call("user/me?settings=false", { method: "GET" });
    return { state: "connected" };
  }

  async createTorrent(magnet: string, cachedOnly: boolean): Promise<TorBoxJob> {
    if (!isMagnet(magnet)) throw new TorBoxClientError("Enter a valid BitTorrent magnet URI.", 400, "invalid_magnet");
    const body = new FormData();
    body.set("magnet", magnet);
    body.set("add_only_if_cached", String(cachedOnly));
    body.set("seed", "3");
    const payload = await this.call("torrents/createtorrent", { method: "POST", body });
    const rawId = payload.data?.torrent_id ?? payload.data?.id;
    return {
      state: "submitted",
      jobId: typeof rawId === "string" || typeof rawId === "number" ? String(rawId) : null,
      detail: payload.detail || "TorBox accepted the download.",
    };
  }

  private async call(path: string, init: RequestInit): Promise<TorBoxResponse> {
    const apiKey = getTorBoxConfiguration().apiKey;
    if (!apiKey) throw new TorBoxClientError("TorBox is not configured.", 503, "torbox_not_configured");
    let response: Response;
    try {
      response = await this.fetcher(`${TORBOX_API_ROOT}/${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json", ...(init.headers ?? {}) },
      });
    } catch {
      throw new TorBoxClientError("TorBox could not be reached.", 502, "torbox_unavailable");
    }
    const text = await response.text();
    if (text.length > 1_000_000) throw new TorBoxClientError("TorBox returned too much data.", 502, "torbox_response_too_large");
    let payload: TorBoxResponse;
    try { payload = JSON.parse(text) as TorBoxResponse; } catch { throw new TorBoxClientError("TorBox returned an invalid response.", 502, "torbox_invalid_response"); }
    if (!response.ok || payload.success === false) {
      const authenticationFailed = response.status === 401 || response.status === 403;
      throw new TorBoxClientError(authenticationFailed ? "TorBox rejected the configured API key." : (payload.detail || "TorBox rejected the request."), authenticationFailed ? 502 : response.status || 502, authenticationFailed ? "torbox_auth_failed" : "torbox_request_failed");
    }
    return payload;
  }
}

function isMagnet(value: string) {
  return value.length <= 8192 && /^magnet:\?xt=urn:btih:[a-z0-9]{32,64}(?:&|$)/i.test(value);
}
