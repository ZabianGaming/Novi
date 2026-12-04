import { join } from "node:path";
import { createLocalD1 } from "./services/local-d1.mjs";

const dataRoot = process.env.NOVI_DATA_ROOT || process.cwd();
globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: createLocalD1(join(dataRoot, "novi.sqlite3")) };
await import("./server.js");
