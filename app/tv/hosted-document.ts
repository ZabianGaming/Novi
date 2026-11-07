/** Both delivery targets read the canonical packaged markup, never a copied UI. */
export function hostedTvDocument(template: string, accountId: string, icon = "/novi-mark.svg") {
  return template.replace("Novi Standalone Preview</title>", "Novi TV</title>")
    .replace('href="launcher.css"', 'href="/tv/assets/launcher.css"')
    .replace('href="pairing.css"', 'href="/tv/assets/pairing.css"')
    .replace('src="icon.png"', 'src="' + icon + '"')
    .replace('<script src="config.js"></script>', '<script>window.NOVI_TV_CONFIG={origin:location.origin,hosted:true,accountId:' + JSON.stringify(accountId).replace(/</g, "\\u003c") + '};</script>')
    .replace('src="player.js"', 'src="/tv/assets/player.js"')
    .replace('src="pairing.js"', 'src="/tv/assets/pairing.js"')
    .replace('src="qr-generator.js"', 'src="/tv/assets/qr-generator.js"')
    .replace('src="launcher.js"', 'src="/tv/assets/launcher.js"');
}
export function hostedTvHref(parameters: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const key of ["view", "q", "offset", "mediaType", "tvdbId", "season", "episode"]) {
    const value = parameters[key];
    if (typeof value === "string" && value.length <= 240) query.set(key, value);
  }
  return "/tv/app" + (query.size ? "?" + query : "");
}
