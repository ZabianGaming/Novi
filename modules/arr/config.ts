export type ArrKind = "sonarr" | "radarr";

export interface ArrConfiguration {
  kind: ArrKind;
  name: string;
  configured: boolean;
  baseUrl?: string;
  apiKey?: string;
  rootFolder?: string;
  qualityProfileId?: number;
  allowPrivateAddress: boolean;
}

export function getArrConfigurations(): Record<ArrKind, ArrConfiguration> {
  return {
    sonarr: readConfiguration("sonarr", "Sonarr"),
    radarr: readConfiguration("radarr", "Radarr"),
  };
}

function readConfiguration(kind: ArrKind, name: string): ArrConfiguration {
  const prefix = kind.toUpperCase();
  const baseUrl = process.env[`${prefix}_BASE_URL`]?.trim();
  const apiKey = process.env[`${prefix}_API_KEY`]?.trim();
  const qualityProfile = Number(process.env[`${prefix}_QUALITY_PROFILE_ID`]);

  return {
    kind,
    name,
    configured: Boolean(baseUrl && apiKey),
    ...(baseUrl ? { baseUrl } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(process.env[`${prefix}_ROOT_FOLDER`]?.trim() ? { rootFolder: process.env[`${prefix}_ROOT_FOLDER`]!.trim() } : {}),
    ...(Number.isSafeInteger(qualityProfile) && qualityProfile > 0 ? { qualityProfileId: qualityProfile } : {}),
    allowPrivateAddress: process.env[`${prefix}_ALLOW_PRIVATE_ADDRESS`] === "true",
  };
}
