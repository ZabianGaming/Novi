// Lets a test import app modules the way the bundler does (extensionless and
// `@/` paths, Next's request APIs). Import it first, and only in tests that load
// app modules directly: the built worker misbehaves when this hook is active.
import { register } from "node:module";
register("./resolve.mjs", import.meta.url);
