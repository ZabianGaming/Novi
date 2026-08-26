import { resolve } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";

const dataRoot = resolve(process.env.NOVI_DATA_ROOT || ".novi");
const database = createLocalD1(resolve(dataRoot, "novi.sqlite3"));

globalThis.__NOVI_RUNTIME_BINDINGS__ = {
  ...globalThis.__NOVI_RUNTIME_BINDINGS__,
  DB: database,
};

await import("../node_modules/vinext/dist/cli.js");
