export interface TorBoxConfiguration { configured: boolean; apiKey?: string; allowClientKeyExposure: boolean; }

export function getTorBoxConfiguration(): TorBoxConfiguration {
  const apiKey = process.env.TORBOX_API_KEY?.trim();
  return { configured: Boolean(apiKey), allowClientKeyExposure: process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE === "true", ...(apiKey ? { apiKey } : {}) };
}
