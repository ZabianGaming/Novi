import { createHmac, randomBytes } from "node:crypto";

export const pairingPollSeconds = 5;
export type PairingOperation = "start" | "status" | "lookup" | "approve" | "decline" | "cancel";
export interface PairingRecord {
  state: string; expiresAt?: string; retryAfterSeconds?: number;
  target?: string; label?: string;
}
export type PairingStore = (parameters: Record<string, string | null>) => Promise<PairingRecord>;
export class TvPairingError extends Error {
  status: number; code: string; retryAfterSeconds?: number;
  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message); this.status = status; this.code = code; this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Short-lived approvals; session exchange uses a separate fenced RPC. */
export class TvPairingService {
  private serverId: string; private secret: string; private store: PairingStore;
  constructor(serverId: string, secret: string, store: PairingStore) {
    this.serverId = serverId; this.secret = secret; this.store = store;
    if (!serverId || secret.length < 8) throw new TvPairingError(503, "pairing_unavailable", "TV sign-in is unavailable.");
  }
  hash(kind: string, value: string) {
    return createHmac("sha256", this.secret).update(JSON.stringify(["novi-tv-pairing-v1", this.serverId, kind, value])).digest("hex");
  }
  private async run(operation: PairingOperation, parameters: Record<string, string | null>) {
    const result = await this.store({ p_server_id: this.serverId, p_operation: operation, ...parameters });
    if (result.state === "limited") throw new TvPairingError(429, "pairing_rate_limited", "Please wait before trying again.", Math.min(300, Math.max(5, result.retryAfterSeconds || 5)));
    if (result.state === "invalid") throw new TvPairingError(400, "invalid_pairing", "Invalid TV sign-in request.");
    if (!["pending", "approved", "preparing", "ready", "verifying", "completed", "failed", "cancelled", "expired", "unavailable", "collision"].includes(result.state)) {
      throw new TvPairingError(503, "pairing_unavailable", "TV sign-in is temporarily unavailable.");
    }
    // Deliberately whitelist output; a future storage field cannot expose account/session data.
    return { state: ["preparing", "ready", "verifying"].includes(result.state) ? "approved" : result.state, expiresAt: result.expiresAt, target: result.target, label: result.label };
  }
  async start(target: unknown, label: unknown, peer: string) {
    if ((target !== "ipk" && target !== "browser") || typeof label !== "string" ||
        !label.trim() || label.length > 60 || Array.from(label).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
      throw new TvPairingError(400, "invalid_pairing", "Choose a TV type and a name of up to 60 characters.");
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const code = Array.from(randomBytes(8), byte => alphabet[byte & 31]).join("");
      const id = randomBytes(16).toString("hex"), deviceSecret = randomBytes(32).toString("base64url");
      const result = await this.run("start", { p_id: id, p_code_hash: this.hash("code", code),
        p_device_hash: this.hash("device", deviceSecret), p_target: target, p_label: label.trim(), p_peer_hash: this.hash("peer", peer) });
      if (result.state === "collision") continue;
      if (result.state !== "pending" || !result.expiresAt) throw new TvPairingError(503, "pairing_unavailable", "Could not start TV sign-in.");
      return { id, deviceSecret, code: code.slice(0, 4) + "-" + code.slice(4), expiresAt: result.expiresAt, intervalSeconds: pairingPollSeconds };
    }
    throw new TvPairingError(503, "pairing_unavailable", "Could not start TV sign-in. Try again.");
  }
  async device(operation: "status" | "cancel", id: unknown, secret: unknown) {
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) || typeof secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(secret)) {
      throw new TvPairingError(400, "invalid_pairing", "Invalid TV sign-in request.");
    }
    return this.run(operation, { p_id: id, p_device_hash: this.hash("device", secret) });
  }
  async phone(operation: "lookup" | "approve" | "decline", code: unknown, userId: string, peer: string) {
    const normalized = typeof code === "string" ? code.toUpperCase().replace(/[- ]/g, "") : "";
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(normalized) || !userId) throw new TvPairingError(400, "invalid_pairing", "Enter the code shown on your TV.");
    return this.run(operation, { p_code_hash: this.hash("code", normalized), p_user_id: userId, p_peer_hash: this.hash("peer", peer) });
  }
}
