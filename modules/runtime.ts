interface NoviRuntimeBindings { DB?: D1Database; MEDIA?: R2Bucket; }
declare global { var __NOVI_RUNTIME_BINDINGS__: NoviRuntimeBindings | undefined; }
export function getRuntimeBindings(): NoviRuntimeBindings { return { MEDIA: globalThis.__NOVI_RUNTIME_BINDINGS__?.MEDIA }; }
export function databaseBinding(): D1Database | null { return getRuntimeBindings().DB || null; }
export function mediaBinding(): R2Bucket | null { return getRuntimeBindings().MEDIA || null; }
