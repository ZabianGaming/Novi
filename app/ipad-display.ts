/** iPadOS can send either an iPad or a desktop Mac user agent. Run before paint. */
export const iPadDisplayBootstrap = `(function(){
  if (/iPad/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    document.documentElement.setAttribute("data-novi-ipad", "true");
  }
})();`;

/**
 * Snapshot the display attributes the head bootstraps set on <html>. Runs right
 * after them and must stay ES5: the TV's polyfills have not loaded yet.
 */
export const displayAttributesSnapshot = `(function(){var root=document.documentElement,saved={};for(var i=0;i<root.attributes.length;i++){var name=root.attributes[i].name;if(name.indexOf("data-novi-")===0||name==="style")saved[name]=root.attributes[i].value;}window.__noviDisplayAttributes=saved;})();`;
