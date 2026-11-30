# Standalone webOS updates

Publish TV packages as GitHub Releases on `ZabianGaming/Novi`. Each TV release uses the tag `webos-vX.Y.Z` and an uploaded asset named `org.novi.tv.standalone_X.Y.Z_all.ipk`. The tag and asset versions must match the version embedded in the package. Published prereleases with this tag format also appear in the standalone preview app.

1. Set the next standalone version in `scripts/build-webos.mjs` and push the commit you intend to release. Run `npm run release:webos -- --dry-run` to build or verify the IPK and show the commit, tag, and checksum.
2. Sign in to GitHub CLI with release write access and run `npm run release:webos -- --publish` when the build is ready for TV testers. The script uploads to a draft, checks the GitHub asset checksum, and publishes it as a prerelease. Keep the IPK and build receipt for retries. The script reuses an identical release and stops if the tag or asset conflicts.
3. On the TV, open **Settings → Check for Updates**. Enable **Check for updates on launch** for one background check after sign-in when Novi starts.
4. **Rooted TVs with Homebrew Channel:** pressing **Check for Updates** shows "A new update is found. Would you like to update now?" Choosing **Yes** asks Homebrew Channel's service (`luna://org.webosbrew.hbchannel.service/install`) to download the release IPK, verify it against the SHA-256 digest GitHub reports for the asset, and install it over the running app; Novi then reloads. The launch-time check only shows a notice. If the install fails, the dialog shows the error and the manual steps below. The Worker returns `ipkUrl` and `sha256` only when the asset's GitHub download URL and `sha256:` digest are present, so releases published by `npm run release:webos` qualify.
5. **Other TVs:** download the IPK from the release on the computer paired with the TV. Install it over the existing app using webOS Dev Manager or `ares-install --device <tv-name> <path-to-ipk>`. Keep the same app ID.

The Worker can read the public release feed directly. To use an authenticated request, add an optional `NOVI_TV_RELEASES_TOKEN` Worker secret scoped to `ZabianGaming/Novi` with **Contents: Read-only**. The Worker returns the matching version and tag to the signed-in TV client.

Use `npm run build:webos -- standalone` for preview tests. Publishing is an explicit step because every published standalone prerelease can appear in the preview TV's update checker.

## Production standalone package

Production and preview are separate installed apps. Production uses `org.novi.tv`, title **Novi**, and **`https://novi.stream`** (the production Worker's custom domain); preview keeps `org.novi.tv.standalone` and its preview Worker. Both package the same local interface/player/QR assets, without embedding credentials. Switching from preview requires a separate sign-in; future production updates keep the production ID and origin unchanged. The 0.6.23 production package changes the initial 0.6.22 Worker-hostname configuration to this custom domain, so anyone who signed into 0.6.22 must sign in once on the new origin. QR phone URLs derive from that same origin and therefore use `https://novi.stream/tv/connect#code=…` after production QR activation. Cloud deployment scripts can continue identifying the Worker through its existing workers.dev endpoint.

| Task | Command |
| --- | --- |
| Build a production standalone IPK locally | `npm run build:webos:production` |
| Verify/build a production package without publishing | `npm run release:webos:production -- --dry-run` |
| Publish a tested production package, from pushed `main` only | `npm run release:webos:production -- --publish` |

The explicit target behind these commands is `standalone-production`. Output is `dist-webos/standalone-production/org.novi.tv_X.Y.Z_all.ipk`, with a checksum/source-revision receipt alongside it. The older `build:webos -- production` target remains the legacy wrapper; use the dedicated command above for the packaged client.

Production releases use **`webos-production-vX.Y.Z`** and the matching **`org.novi.tv_X.Y.Z_all.ipk`** asset, published as a stable release. Preview retains `webos-vX.Y.Z` and its standalone-preview asset. The production Worker excludes preview releases and production prereleases; the production client additionally rejects preview tags from older Workers. The release command rejects production publication from feature branches, but allows local builds/dry-runs for acceptance. It never merges a branch, deploys a Worker, or uploads an IPK unless `--publish` was explicitly requested.

### Before merging the QR feature

The current production test package is **0.6.23**. Install it alongside preview and test password login, browsing, playback/progress, and reopening the app. The production Worker intentionally remains unchanged until the owner accepts this package and requests the merge. The 2026-11-06 read-only probes confirmed the standalone configuration endpoint returns 200 on both production hostnames, while the QR capability endpoint returns 401 on the existing production revision. Therefore use password login for this pre-merge test; production QR and channel-aware update checking require the later backend deployment/activation. No GitHub release is needed to install this local test package.

After acceptance: merge/push `main`, run the authorized production cloud release, verify production's existing Supabase/encryption configuration, enable QR login there deliberately, and test production QR sign-in. The SQL migrations already applied to the shared database should not be rerun merely for installation. Publish the production IPK separately when ready. Keep production's own server identity; never copy preview secrets or identity.
