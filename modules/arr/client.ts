import { assertSafeConnectorUrl, ConnectorPolicyError } from "../connectors/network-policy";
import { getArrConfigurations, type ArrConfiguration, type ArrKind } from "./config";

interface ArrRecord extends Record<string, unknown> {
  id?: number;
  title?: string;
  tvdbId?: number;
  tmdbId?: number;
}

export interface ArrRequestResult {
  provider: ArrKind;
  state: "requested" | "already_requested";
  title: string;
  providerItemId: number | null;
}

export class ArrClientError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "ArrClientError";
  }
}

export class ArrClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async request(kind: ArrKind, externalId: number): Promise<ArrRequestResult> {
    const config = getArrConfigurations()[kind];
    if (!config.configured || !config.baseUrl || !config.apiKey) {
      throw new ArrClientError(`${config.name} is not configured.`, 503, `${kind}_not_configured`);
    }

    const existing = await this.getJson<ArrRecord[]>(config, `${kind === "sonarr" ? "series" : "movie"}?${kind === "sonarr" ? "tvdbId" : "tmdbId"}=${externalId}`);
    if (existing[0]) return normalizeResult(kind, existing[0], "already_requested");

    const lookupTerm = `${kind === "sonarr" ? "tvdb" : "tmdb"}:${externalId}`;
    const matches = await this.getJson<ArrRecord[]>(config, `${kind === "sonarr" ? "series" : "movie"}/lookup?term=${encodeURIComponent(lookupTerm)}`);
    const record = matches.find((candidate) => candidate[kind === "sonarr" ? "tvdbId" : "tmdbId"] === externalId) ?? matches[0];
    if (!record) throw new ArrClientError(`${config.name} could not find that title.`, 404, `${kind}_title_not_found`);

    const [qualityProfileId, rootFolderPath] = await Promise.all([
      this.resolveQualityProfile(config),
      this.resolveRootFolder(config),
    ]);
    const body = kind === "sonarr"
      ? { ...record, qualityProfileId, rootFolderPath, monitored: true, seasonFolder: true, addOptions: { monitor: "all", searchForMissingEpisodes: true } }
      : { ...record, qualityProfileId, rootFolderPath, monitored: true, minimumAvailability: "released", addOptions: { searchForMovie: true } };
    const created = await this.sendJson<ArrRecord>(config, kind === "sonarr" ? "series" : "movie", body);
    return normalizeResult(kind, created, "requested");
  }

  private async resolveQualityProfile(config: ArrConfiguration) {
    if (config.qualityProfileId) return config.qualityProfileId;
    const profiles = await this.getJson<Array<{ id?: number }>>(config, "qualityprofile");
    const id = profiles[0]?.id;
    if (!id) throw new ArrClientError(`${config.name} has no quality profile available.`, 409, `${config.kind}_profile_required`);
    return id;
  }

  private async resolveRootFolder(config: ArrConfiguration) {
    if (config.rootFolder) return config.rootFolder;
    const folders = await this.getJson<Array<{ path?: string }>>(config, "rootfolder");
    const path = folders[0]?.path;
    if (!path) throw new ArrClientError(`${config.name} has no root folder available.`, 409, `${config.kind}_root_folder_required`);
    return path;
  }

  private async getJson<T>(config: ArrConfiguration, path: string): Promise<T> {
    return this.fetchJson<T>(config, path, { method: "GET" });
  }

  private async sendJson<T>(config: ArrConfiguration, path: string, body: unknown): Promise<T> {
    return this.fetchJson<T>(config, path, { method: "POST", body: JSON.stringify(body) });
  }

  private async fetchJson<T>(config: ArrConfiguration, path: string, init: RequestInit): Promise<T> {
    let endpoint: URL;
    try {
      const root = assertSafeConnectorUrl(config.baseUrl!, config.allowPrivateAddress, config.name);
      endpoint = new URL(`api/v3/${path}`, root.href.endsWith("/") ? root : `${root.href}/`);
    } catch (error) {
      if (error instanceof ConnectorPolicyError) throw new ArrClientError(error.message, 400, `${config.kind}_policy_blocked`);
      throw error;
    }

    let response: Response;
    try {
      response = await this.fetcher(endpoint, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(12_000),
        headers: { "x-api-key": config.apiKey!, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) },
      });
    } catch {
      throw new ArrClientError(`${config.name} could not be reached.`, 502, `${config.kind}_unavailable`);
    }
    if (!response.ok) {
      const status = response.status === 401 || response.status === 403 ? 502 : response.status >= 400 && response.status < 500 ? response.status : 502;
      throw new ArrClientError(`${config.name} rejected the request.`, status, `${config.kind}_request_failed`);
    }
    const text = await response.text();
    if (text.length > 2_000_000) throw new ArrClientError(`${config.name} returned too much data.`, 502, `${config.kind}_response_too_large`);
    try { return JSON.parse(text) as T; } catch { throw new ArrClientError(`${config.name} returned an invalid response.`, 502, `${config.kind}_invalid_response`); }
  }
}

function normalizeResult(provider: ArrKind, record: ArrRecord, state: ArrRequestResult["state"]): ArrRequestResult {
  return {
    provider,
    state,
    title: typeof record.title === "string" ? record.title : "Requested title",
    providerItemId: Number.isSafeInteger(record.id) ? record.id! : null,
  };
}
