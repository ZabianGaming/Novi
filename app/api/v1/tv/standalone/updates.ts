const repository = "ManneredZebra/Novi";
const tagPattern = /^webos-v(\d{1,4}\.\d{1,4}\.\d{1,4})$/;

type Release = { tag_name: string; draft: boolean; assets: { name: string; state: string }[] };

export class ReleaseAccessError extends Error {
  constructor(readonly code: "release_access_missing" | "release_access_rejected") {
    super("GitHub release access is unavailable.");
  }
}

export async function latestWebosRelease() {
  const token = process.env.NOVI_TV_RELEASES_TOKEN?.trim();
  if (!token) throw new ReleaseAccessError("release_access_missing");
  const response = await fetch(`https://api.github.com/repos/${repository}/releases?per_page=100`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Novi-TV",
      Authorization: `Bearer ${token}`,
    },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if ([401, 403, 404].includes(response.status) && response.headers.get("x-ratelimit-remaining") !== "0"
      && !response.headers.has("retry-after")) throw new ReleaseAccessError("release_access_rejected");
  if (!response.ok) throw new Error("Release feed unavailable");
  const releases: Release[] = await response.json();
  let latest: { version: string; tag: string } | null = null;
  for (const release of releases) {
    const version = tagPattern.exec(release.tag_name)?.[1];
    if (!version || release.draft || !release.assets.some(asset =>
      asset.state === "uploaded" && asset.name === `org.novi.tv.standalone_${version}_all.ipk`)) continue;
    if (!latest || versionNumber(version) > versionNumber(latest.version)) {
      latest = { version, tag: release.tag_name };
    }
  }
  return latest;
}

function versionNumber(version: string) {
  return version.split(".").reduce((value, part) => value * 10000 + Number(part), 0);
}
