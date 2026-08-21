interface NoviRuntimeBindings { DB?: D1Database; MEDIA?: R2Bucket; }
declare global { var __NOVI_RUNTIME_BINDINGS__: NoviRuntimeBindings | undefined; }
export function getRuntimeBindings(): NoviRuntimeBindings { return globalThis.__NOVI_RUNTIME_BINDINGS__ ?? {}; }
