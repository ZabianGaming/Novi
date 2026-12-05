import { getRuntimeBindings } from "../runtime.ts";
import { DatabaseMediaSourceProvider } from "./database-provider.ts";

export class R2MediaSourceProvider extends DatabaseMediaSourceProvider {
  constructor(database: D1Database | undefined) { super("r2", database); }
  async health() { return { status: getRuntimeBindings().MEDIA ? "healthy" as const : "unavailable" as const, checkedAt: new Date().toISOString(), ...(!getRuntimeBindings().MEDIA ? { detail: "R2 media binding is not configured." } : {}) }; }
}
