/** iPadOS can send either an iPad or a desktop Mac user agent. Run before paint. */
export const iPadDisplayBootstrap = `(function(){
  if (/iPad/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    document.documentElement.setAttribute("data-novi-ipad", "true");
  }
})();`;
