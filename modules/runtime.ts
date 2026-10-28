import { deploymentMode, assertCloudOperationalStores } from "./deployment/profile.ts";
interface NoviRuntimeBindings { DB?: D1Database; MEDIA?: R2Bucket; }
declare global { var __NOVI_RUNTIME_BINDINGS__: NoviRuntimeBindings | undefined; }
export function getRuntimeBindings(): NoviRuntimeBindings { if (deploymentMode() === "cloud") { assertCloudOperationalStores(); return { MEDIA: globalThis.__NOVI_RUNTIME_BINDINGS__?.MEDIA }; } return globalThis.__NOVI_RUNTIME_BINDINGS__ ?? {}; }
