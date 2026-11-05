# Standalone webOS updates

Publish TV packages as GitHub Releases on `ManneredZebra/Novi`. Each TV release uses the tag `webos-vX.Y.Z` and an uploaded asset named `org.novi.tv.standalone_X.Y.Z_all.ipk`. The tag and asset versions must match the version embedded in the package. Published prereleases with this tag format also appear in the standalone preview app.

1. Set the next standalone version in `scripts/build-webos.mjs`, then run `npm run build:webos -- standalone` from the revision you intend to tag.
2. On GitHub, create a release with the matching tag targeting that revision. Attach the IPK from `dist-webos/standalone` and publish after the upload finishes.
3. On the TV, open **Settings → Check for Updates**. Enable **Check for updates on launch** for one background check after sign-in when Novi starts.
4. Download the IPK from the release on the computer paired with the TV. Install it over the existing app using webOS Dev Manager or `ares-install --device <tv-name> <path-to-ipk>`. Keep the same app ID.

For a repository that requires authentication, add `NOVI_TV_RELEASES_TOKEN` as a Cloudflare Worker secret on the deployment used by the TV package. Use a fine-grained GitHub token scoped to the Novi repository with **Contents: Read-only**. The Worker reads release metadata and returns only the matching release version and tag to the authenticated TV client. Download the package from GitHub while signed in with repository access.
