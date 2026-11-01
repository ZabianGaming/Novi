import type { Plugin } from "vite";

// Lightning CSS encodes browser versions as major << 16 | minor << 8 | patch.
export const legacyCssTargets = { chrome: 68 << 16 };

// Vinext itself calls Object.hasOwn before Novi's client provider (and core-js)
// renders. These two fallbacks must run in dependency chunks, not just the app.
export const legacyClientGlobals = "if(typeof globalThis==='undefined'){window.globalThis=window;}\nif(typeof Object.hasOwn!=='function'){Object.defineProperty(Object,'hasOwn',{configurable:true,writable:true,value:function(object,key){return Object.prototype.hasOwnProperty.call(object,key);}});}\n";

/** Dependencies execute before entry modules, so initialize each browser chunk. */
export function browserCompatibility(): Plugin {
  return {
    name: "novi-legacy-client-globals",
    applyToEnvironment: environment => environment.name === "client",
    renderChunk: code => ({ code: legacyClientGlobals + code, map: null }),
  };
}
