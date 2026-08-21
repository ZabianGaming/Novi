import { getTvdbConfiguration } from "./config";

const TVDB_API_ROOT = "https://api4.thetvdb.com/v4";
const TOKEN_TTL_MS = 28 * 24 * 60 * 60 * 1000;

interface TvdbLoginResponse {
  status: string;
  data?: { token?: string };
}

interface TvdbSearchRecord {
  tvdb_id?: string;
  id?: string;
  name?: string;
  name_translated?: string;
  year?: string;
  country?: string;
  overview?: string;
  overview_translated?: string[];
  slug?: string;
  type?: string;
}

interface TvdbSearchResponse {
  status: string;
  data?: TvdbSearchRecord[];
}

export interface TvdbSeriesSearchResult {
  tvdbId: string;
  name: string;
  year: string | null;
  country: string | null;
  overview: string | null;
  slug: string | null;
}

export class TvdbError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "TvdbError";
  }
}

let tokenCache: { value: string; expiresAt: number } | null = null;

export class TvdbClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async searchSeries(query: string, limit = 10): Promise<TvdbSeriesSearchResult[]> {
    const token = await this.getToken();
    const params = new URLSearchParams({
      query,
      type: "series",
      limit: String(Math.min(Math.max(limit, 1), 20)),
    });
    const response = await this.fetcher(`${TVDB_API_ROOT}/search?${params}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    });

    if (!response.ok) {
      if (response.status === 401) tokenCache = null;
      const status = response.status === 429 ? 429 : 502;
      throw new TvdbError("TheTVDB search is currently unavailable.", status, "tvdb_search_failed");
    }

    const payload = await response.json() as TvdbSearchResponse;
    return (payload.data ?? [])
      .filter((record) => record.type === "series" && (record.tvdb_id || record.id) && (record.name_translated || record.name))
      .map((record) => ({
        tvdbId: String(record.tvdb_id ?? record.id),
        name: String(record.name_translated ?? record.name),
        year: record.year || null,
        country: record.country || null,
        overview: record.overview || record.overview_translated?.[0] || null,
        slug: record.slug || null,
      }));
  }

  private async getToken(): Promise<string> {
    if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.value;

    const config = getTvdbConfiguration();
    if (!config.apiKey) {
      throw new TvdbError("TheTVDB is not configured.", 503, "tvdb_not_configured");
    }

    const body = {
      apikey: config.apiKey,
      ...(config.subscriberPin ? { pin: config.subscriberPin } : {}),
    };
    const response = await this.fetcher(`${TVDB_API_ROOT}/login`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new TvdbError("TheTVDB rejected the configured credentials.", 502, "tvdb_auth_failed");
    }

    const payload = await response.json() as TvdbLoginResponse;
    const token = payload.data?.token;
    if (!token) throw new TvdbError("TheTVDB returned an invalid login response.", 502, "tvdb_invalid_response");

    tokenCache = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return token;
  }
}
