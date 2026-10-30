import type { Plugin } from "vite";

// Lightning CSS encodes browser versions as major << 16 | minor << 8 | patch.
export const legacyCssTargets = { chrome: 68 << 16 };

export const legacyClientGlobals = "if(typeof globalThis==='undefined'){window.globalThis=window;}\n";

/** Dependencies execute before entry modules, so initialize each browser chunk. */
export function browserCompatibility(): Plugin {
  return {
    name: "novi-legacy-client-globals",
    applyToEnvironment: environment => environment.name === "client",
    renderChunk: code => ({ code: legacyClientGlobals + code, map: null }),
  };
}
