const repository = "ZabianGaming/Novi";

type Asset = { name: string; state: string; browser_download_url?: string; digest?: string | null };
type Release = { tag_name: string; draft: boolean; prerelease?: boolean; assets: Asset[] };
export type WebosRelease = { version: string; tag: string; ipkUrl?: string; sha256?: string };

export class ReleaseAccessError extends Error {
  constructor(readonly code: "release_access_rejected") {
    super("GitHub release access is unavailable.");
  }
}

export async function latestWebosRelease() {
  const production = process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "production";
  const tagPattern = production ? /^webos-production-v(\d{1,4}\.\d{1,4}\.\d{1,4})$/ : /^webos-v(\d{1,4}\.\d{1,4}\.\d{1,4})$/;
  const appId = production ? "org.novi.tv" : "org.novi.tv.standalone";
  const token = process.env.NOVI_TV_RELEASES_TOKEN?.trim();
  const signal = AbortSignal.timeout(8000);
  const requestReleases = (readToken?: string) => fetch(`https://api.github.com/repos/${repository}/releases?per_page=100`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Novi-TV",
      ...(readToken ? { Authorization: `Bearer ${readToken}` } : {}),
    },
    redirect: "manual",
    signal,
  });
  const accessRejected = (response: Response) => [401, 403, 404].includes(response.status)
    && response.headers.get("x-ratelimit-remaining") !== "0" && !response.headers.has("retry-after");
  let response = await requestReleases(token);
  if (token && accessRejected(response)) {
    await response.body?.cancel();
    response = await requestReleases();
  }
  if (accessRejected(response)) throw new ReleaseAccessError("release_access_rejected");
  if (!response.ok) throw new Error("Release feed unavailable");
  const releases: Release[] = await response.json();
  let latest: WebosRelease | null = null;
  for (const release of releases) {
    const version = tagPattern.exec(release.tag_name)?.[1];
    const asset = version && release.assets.find(entry => entry.state === "uploaded" && entry.name === `${appId}_${version}_all.ipk`);
    if (!version || !asset || release.draft || (production && release.prerelease)) continue;
    if (!latest || versionNumber(version) > versionNumber(latest.version)) {
      latest = { version, tag: release.tag_name, ...installableAsset(release.tag_name, asset) };
    }
  }
  return latest;
}

// Rooted TVs install through Homebrew Channel, which needs the exact GitHub
// download URL and the SHA-256 digest GitHub computed for the uploaded asset.
function installableAsset(tag: string, asset: Asset) {
  const ipkUrl = `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset.name)}`;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "")?.[1];
  return asset.browser_download_url === ipkUrl && sha256 ? { ipkUrl, sha256 } : {};
}

function versionNumber(version: string) {
  return version.split(".").reduce((value, part) => value * 10000 + Number(part), 0);
}
