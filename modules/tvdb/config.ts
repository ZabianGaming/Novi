export interface TvdbConfiguration {
  configured: boolean;
  apiKey?: string;
  subscriberPin?: string;
}

export function getTvdbConfiguration(): TvdbConfiguration {
  const apiKey = process.env.TVDB_API_KEY?.trim();
  const subscriberPin = process.env.TVDB_SUBSCRIBER_PIN?.trim();

  return {
    configured: Boolean(apiKey),
    ...(apiKey ? { apiKey } : {}),
    ...(subscriberPin ? { subscriberPin } : {}),
  };
}
