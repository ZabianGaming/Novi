import { TorBoxClient } from "../torbox/client.ts";
import { DatabaseMediaSourceProvider } from "./database-provider.ts";

export class TorBoxMediaSourceProvider extends DatabaseMediaSourceProvider {
  private readonly client: TorBoxClient;
  constructor(database: D1Database | undefined, client = new TorBoxClient()) { super("torbox", database); this.client = client; }
  async health() {
    try { await this.client.health(); return { status: "healthy" as const, checkedAt: new Date().toISOString() }; }
    catch (error) { return { status: "unavailable" as const, checkedAt: new Date().toISOString(), detail: error instanceof Error ? error.message : "TorBox is unavailable." }; }
  }
}
