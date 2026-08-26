import { currentOriginKind, isAddressInCidrs, type ConnectionSettings } from "./connections.ts";

export interface ClientNetworkContext {
  ingress: "direct" | "trusted-proxy" | "cloudflare" | "unknown";
  peerAddress: string | null;
  clientAddress: string | null;
  isConfiguredLan: boolean;
  selectedOrigin: "lan" | "public" | "unknown";
}

export function createClientNetworkContext(request: Request, settings: ConnectionSettings, peerAddress: string | null = null, cloudflareVerified = false): ClientNetworkContext {
  const trustedProxy = isAddressInCidrs(peerAddress, settings.trustedProxyCidrs);
  const forwarded = trustedProxy ? firstForwarded(request.headers.get("forwarded"), request.headers.get("x-forwarded-for")) : null;
  const cloudflareAddress = cloudflareVerified ? request.headers.get("cf-connecting-ip") : null;
  const clientAddress = cloudflareAddress || forwarded || peerAddress;
  return {
    ingress: cloudflareVerified ? "cloudflare" : trustedProxy ? "trusted-proxy" : peerAddress ? "direct" : "unknown",
    peerAddress,
    clientAddress,
    isConfiguredLan: isAddressInCidrs(clientAddress, settings.lanNetworks),
    selectedOrigin: currentOriginKind(request.url, settings),
  };
}

function firstForwarded(forwarded: string | null, xForwardedFor: string | null) {
  const standard = forwarded?.split(",")[0]?.match(/(?:^|;)\s*for=(?:"?)(\[[^\]]+\]|[^;" ]+)/i)?.[1];
  return standard?.replace(/^\[|\]$/g, "") || xForwardedFor?.split(",")[0]?.trim() || null;
}
