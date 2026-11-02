/** Published only after the bridge has updated document flags and remote ownership. */
export const tvModeEvent="novi-tv-mode-updated";
export function readTvMode(){return typeof document!=="undefined"&&document.documentElement.dataset.noviTv==="true";}
export function subscribeTvMode(update:()=>void){window.addEventListener(tvModeEvent,update);return ()=>window.removeEventListener(tvModeEvent,update);}
