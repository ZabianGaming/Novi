import { LocalLibraryClient } from "../library/client.ts";
import { DatabaseMediaSourceProvider } from "./database-provider.ts";

export class LocalMediaSourceProvider extends DatabaseMediaSourceProvider {
  private readonly client: LocalLibraryClient;
  constructor(database: D1Database | undefined, client = new LocalLibraryClient()) { super("local", database); this.client = client; }
  async health() {
    try { await this.client.health(); return { status: "healthy" as const, checkedAt: new Date().toISOString() }; }
    catch (error) { return { status: "unavailable" as const, checkedAt: new Date().toISOString(), detail: error instanceof Error ? error.message : "Local media worker is unavailable." }; }
  }
}
