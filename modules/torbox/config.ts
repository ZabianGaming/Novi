export interface TorBoxConfiguration { configured: boolean; apiKey?: string; }

export function getTorBoxConfiguration(): TorBoxConfiguration {
  const apiKey = process.env.TORBOX_API_KEY?.trim();
  return { configured: Boolean(apiKey), ...(apiKey ? { apiKey } : {}) };
}
