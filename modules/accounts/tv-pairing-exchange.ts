import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { TvPairingError, type TvPairingService } from "./tv-pairing.ts";

export interface ExchangeRecord { state: string; userId?: string; ciphertext?: string; startedAt?: string; }
export type ExchangeStore = (parameters: Record<string, string | null>) => Promise<ExchangeRecord>;
export interface PairingGrant { tokenHash: string; userId: string; }
interface BrowserSession {
  userId(): Promise<string | null>;
  verify(grant: PairingGrant): Promise<void>;
}
const unavailable = () => new TvPairingError(409, "pairing_restart_required", "Get a new code and approve this TV again.");

/** A preparing claim is never taken over. Persist one OTP before delivery; never mint on retry. */
export class TvPairingExchange {
  private serverId: string; private service: TvPairingService; private key: string;
  private store: ExchangeStore; private authorize: (id: string) => Promise<void>; private issue: (id: string) => Promise<PairingGrant>;
  constructor(serverId: string, service: TvPairingService, key: string, store: ExchangeStore,
    authorize: (id: string) => Promise<void>, issue: (id: string) => Promise<PairingGrant>) {
    this.serverId = serverId; this.service = service; this.key = key; this.store = store; this.authorize = authorize; this.issue = issue;
    if (key.length < 32) throw new TvPairingError(503, "pairing_key_missing", "Phone sign-in is not configured.");
  }
  private seal(grant: PairingGrant, id: string, target: string) {
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(this.key).digest(), iv);
    cipher.setAAD(Buffer.from(JSON.stringify([this.serverId, id, target, grant.userId])));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(grant), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64url");
  }
  private open(ciphertext: string, id: string, target: string, userId: string): PairingGrant {
    try {
      const bytes = Buffer.from(ciphertext, "base64url"), decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(this.key).digest(), bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      decipher.setAAD(Buffer.from(JSON.stringify([this.serverId, id, target, userId])));
      const grant = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
      if (grant.userId !== userId || typeof grant.tokenHash !== "string" || !/^[a-zA-Z0-9_-]{32,2048}$/.test(grant.tokenHash)) throw new Error();
      return grant;
    } catch { throw unavailable(); }
  }
  private scope(id: unknown, secret: unknown, target: unknown, browserSecret?: string) {
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) || typeof secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
      (target !== "ipk" && target !== "browser") || (target === "browser" && !/^[A-Za-z0-9_-]{43}$/.test(browserSecret || ""))) {
      throw new TvPairingError(400, "invalid_pairing", "Invalid TV sign-in request.");
    }
    return { p_server_id: this.serverId, p_id: id, p_device_hash: this.service.hash("device", secret), p_target: target,
      p_browser_hash: target === "browser" ? this.service.hash("browser", browserSecret!) : null };
  }
  async bind(id: string, secret: string, browserSecret: string) {
    const result = await this.store({ ...this.scope(id, secret, "browser", browserSecret), p_operation: "bind" });
    if (result.state !== "pending") throw unavailable();
  }
  async ack(id: unknown, secret: unknown, target: unknown, browserSecret?: string) {
    const result = await this.store({ ...this.scope(id, secret, target, browserSecret), p_operation: "ack" });
    return { state: result.state };
  }
  async redeem(id: unknown, secret: unknown, target: unknown, browserSecret?: string, browser?: BrowserSession) {
    const scope = this.scope(id, secret, target, browserSecret), claim = this.service.hash("claim", randomBytes(32).toString("hex"));
    const run = (operation: string, extra: Record<string, string | null> = {}) => this.store({ ...scope, p_operation: operation, ...extra });
    let result = await run("claim", { p_claim_hash: claim });
    if (result.state === "pending" || result.state === "busy") return { state: result.state };
    if (!result.userId) throw unavailable();
    const userId = result.userId;
    await this.authorize(userId);
    if (target === "browser") {
      if (!browser) throw unavailable();
      const current = await browser.userId();
      if (current && current !== userId) throw new TvPairingError(409, "pairing_account_changed", "Your account changed. Reload before connecting this TV.");
      if (current === userId) {
        const closed = await run(result.state === "completed" ? "ack" : "fail", { p_claim_hash: claim });
        if (closed.state !== "failed" && closed.state !== "completed") throw unavailable();
        return { signedIn: true };
      }
      if (result.state === "verifying" && result.startedAt && Date.now() - Date.parse(result.startedAt) < 30000) return { state: "busy" };
    }
    if (result.state === "claimed") {
      try {
        const grant = await this.issue(userId);
        if (grant.userId !== userId) throw unavailable();
        result = await run("publish", { p_claim_hash: claim, p_ciphertext: this.seal(grant, String(id), String(target)) });
      } catch (error) {
        // If publication's response was lost, fail this approval rather than issue again.
        await run("fail", { p_claim_hash: claim }).catch(() => {}); throw error;
      }
    }
    if (result.state !== "ready" || !result.ciphertext) throw unavailable();
    if (target === "ipk") return { state: "ready", grant: this.open(result.ciphertext, String(id), "ipk", userId) };
    result = await run("verify");
    if (result.state === "busy") return { state: "busy" };
    if (result.state !== "verify" || !result.ciphertext) throw unavailable();
    try { await browser!.verify(this.open(result.ciphertext, String(id), "browser", userId)); }
    catch { await run("fail").catch(() => {}); throw unavailable(); }
    // Cookies may already have been delivered if ack fails. Retry checks that identity first.
    await run("ack");
    return { signedIn: true };
  }
}
