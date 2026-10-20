export function downloadAppLinks(fileHref: string, fileName: string, origin: string, direct = false) {
  const url = new URL(fileHref, origin);
  if ((direct ? url.protocol !== "https:" || Boolean(url.username || url.password) : url.origin !== new URL(origin).origin || !["http:", "https:"].includes(url.protocol))) throw new Error("Invalid download origin.");
  const encoded = encodeURIComponent(url.href);
  return {
    vlcPlay: `vlc-x-callback://x-callback-url/stream?url=${encoded}`,
    vlcDownload: `vlc-x-callback://x-callback-url/download?url=${encoded}&filename=${encodeURIComponent(fileName)}`,
    safari: url.protocol === "https:" ? url.href.replace(/^https:/, "x-safari-https:") : null,
  };
}
export function isAppleMobile(userAgent: string, platform: string, touchPoints: number) { return /iPhone|iPad|iPod/i.test(userAgent) || (platform === "MacIntel" && touchPoints > 1); }
