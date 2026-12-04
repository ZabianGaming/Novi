// Module resolution for tests. It only steps in where Node's own resolution
// fails, so ordinary imports resolve exactly as before.
const root = new URL("../../", import.meta.url);
const stubs = { "next/headers": new URL("./next-headers.mjs", import.meta.url).href };

export async function resolve(specifier, context, next) {
  if (stubs[specifier]) return { url: stubs[specifier], shortCircuit: true };
  const target = specifier.startsWith("@/") ? new URL(specifier.slice(2), root).href : specifier;
  try { return await next(target, context); }
  catch (error) {
    const relative = target.startsWith(".") || target.startsWith("/") || target.startsWith("file:");
    if (!relative || !["ERR_MODULE_NOT_FOUND", "ERR_UNSUPPORTED_DIR_IMPORT"].includes(error.code)) throw error;
    for (const suffix of [".ts", ".mjs", ".js", "/index.ts"]) {
      try { return await next(target + suffix, context); } catch { /* try the next form */ }
    }
    throw error;
  }
}
