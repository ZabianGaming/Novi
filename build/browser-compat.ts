import type { Plugin } from "vite";

export const legacyClientGlobals = "if(typeof globalThis==='undefined'){window.globalThis=window;}\n";

/** Dependencies execute before entry modules, so initialize each browser chunk. */
export function browserCompatibility(): Plugin {
  return {
    name: "novi-legacy-client-globals",
    applyToEnvironment: environment => environment.name === "client",
    renderChunk: code => ({ code: legacyClientGlobals + code, map: null }),
  };
}
