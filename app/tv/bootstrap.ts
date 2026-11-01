import { displayModeKey, tvUserAgentPattern } from "./navigation.ts";

// Runs synchronously in the head, before body content can paint. Keep this ES5:
// the TV's polyfills and React have not loaded yet. Only static constants enter it.
export const tvDisplayBootstrap = `(function(){var mode="auto";try{mode=localStorage.getItem(${JSON.stringify(displayModeKey)})||"auto";}catch(e){}var installed=false;try{installed=typeof PalmSystem!=="undefined"&&/^org\\.novi\\.tv(?:\\.preview)?(?: |$)/.test(PalmSystem.identifier||"");}catch(e){}var enabled=installed||mode==="tv"||(mode!=="standard"&&${tvUserAgentPattern.toString()}.test(navigator.userAgent));document.documentElement.setAttribute("data-novi-webos-app",String(installed));document.documentElement.setAttribute("data-novi-tv",String(enabled));})();`;
