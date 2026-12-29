# Samsung Tizen app

Status: the production package (`NoviTVProd.Novi`, **Novi**, `https://novi.stream`)
is installed on the owner's QN75Q70A (Tizen 6.0, Chromium 76). It launches to
sign-in with QR pairing, Clean Home lists it, and password sign-in and browsing
work. Open issues are in [TODO.md](../planning/TODO.md#samsung-tizen-app). Production is the Samsung target in use; the
preview target is kept only for testing a preview Worker.

The Samsung app has no separate UI. It packages the same standalone client as
the LG app and the hosted `/tv/app` (`installer/webos/standalone/`). Fixes to
browsing, playback or pairing reach all three, so maintain the client once and
rebuild both packages.

## Layout

| Path | Purpose |
| --- | --- |
| `installer/webos/standalone/` | Shared client: `index.html`, `launcher.js/css`, `player.js`, `pairing.js/css`. |
| `installer/tizen/config.xml` | Tizen widget template; the build fills the ID, title and version. |
| `installer/tizen/tizen.js` | Samsung adapter, loaded before `launcher.js`. |
| `installer/tizen/icon.png` | 512×512 icon rendered from `public/novi-mark.svg`. |
| `scripts/build-tizen.mjs` | Stages the allowlisted files, signs the `.wgt`, writes a receipt, and can install. |
| `tests/tizen-app.test.mjs` | Adapter, key handling and staging tests. |

Keep the platform split as it is now. Samsung-only behaviour goes in `tizen.js`
or `config.xml`. The shared client reads only `NOVI_TV_CONFIG.platform === "tizen"`,
and only where it cannot be avoided (the update checker and the device platform
name).

## Platform differences

- **Back** is keycode `10009` on Samsung and `461` on LG. Both go through
  `isBack()` in `launcher.js` and `player.js`. When nothing consumes Back, which
  means the app is at the root, `tizen.js` exits the app. The client calls
  `preventDefault()` whenever it handles Back, and the adapter checks for that
  after the client's handler has run.
- **Media keys** have to be registered on Tizen. `tizen.js` registers
  Play/Pause (`10252`), Play, Pause, Stop, Fast-forward and Rewind. Apart from
  `10252`, their keycodes match LG's.
- **Updates.** The in-app checker reads LG IPK releases, so it is hidden on
  Tizen. New versions are installed from Tizen Studio.
- **Origin.** Packaged Tizen pages report `Origin: file://` and Chromium 76+
  adds `Sec-Fetch-Site: cross-site`; LG sends `null`. The server does not depend
  on either: device pairing (`start`, `status`, `cancel`, `redeem`, `ack`)
  authenticates only with its device secret and accepts any origin, and the
  packaged library API uses a bearer token. Both answer with
  `Access-Control-Allow-Origin: *` and no credentials
  (`modules/security/request-policy.ts`, `modules/accounts/tv-pairing-http.ts`,
  `app/api/v1/tv/standalone/handler.ts`). Cookie-based requests, such as phone
  approval and the website's own TV sign-in, still require Novi's own origin.
  Other TV brands therefore need no server change.
- **Playback devices** register with platform `Tizen`. The server does not
  restrict the platform value.
- **Minimum TV:** Tizen 5.5 (2020 models, Chromium 69). The client relies on
  `AbortController` (Chromium 66+), the same baseline as the LG target
  (Chromium 68).

## Build

Requires Tizen Studio with the TV extensions and a **Samsung** certificate
profile (Certificate Manager → Samsung, which includes the TV's DUID). A Tizen
(non-Samsung) certificate will not install on a retail TV.

| Task | Command |
| --- | --- |
| Production package (`NoviTVProd.Novi`, `https://novi.stream`) | `npm run build:tizen` |
| Build production, install it on the connected TV and launch it | `npm run install:tizen` |
| Preview package (`NoviTVPrev.NoviPreview`, preview Worker), only for Worker testing | `npm run build:tizen:preview` |

Output goes to `dist-tizen/<target>/<PackageId>_<version>.wgt` with a
`build-receipt.json` (SHA-256, source revision, dirty flag and signing profile
name). The build signs with the **active** Tizen Studio profile.
`NOVI_TIZEN_PROFILE=<name>` selects a different one. Certificates and passwords
stay in Tizen Studio and never enter the package. The CLI is found on `PATH`,
in `TIZEN_STUDIO`, or in the default install folders.

Bump `tizenVersion` in `scripts/build-tizen.mjs` for each package you deliver.
Tizen versions are `x.y.z`. The Samsung version is independent of the LG
standalone version.

## Install on a TV

1. On the TV, open **Apps**, enter `12345` on the remote, turn **Developer mode**
   on, and set **Host PC IP** to this computer's address. Restart the TV.
2. `C:\tizen-studio\tools\sdb.exe connect <tv-ip>`, then `sdb devices` should list it.
3. `npm run install:tizen`. If several TVs are connected, set
   `NOVI_TIZEN_DEVICE=<ip>:26101`.

Developer mode is lost if the Host PC IP changes or the TV is factory reset.
Port `26101` is closed until developer mode is active and the TV is fully on.

## Clean Home launcher

The owner's Clean Home launcher (`C:\CleanHome\samsung-tv-unlock`, app
`tvunlock02.Launcher`) lists apps from `getAppsInfo()`. It drops names
containing "preview", "service" and similar words to hide Samsung internals.
Novi is let through by package ID (`VIEWER_APP_IDS` in
`apps/Launcher/main.js` matches `NoviTV????.`). If you rename a Novi package ID,
update that pattern too. Clean Home caches its filtered list for 6 hours. After
installing Novi for the first time, run
`py tools/tv_storage.py refresh-apps` in the Clean Home repo, or use its
Refresh apps action.

Clean Home's deploy (`tools/deploy-launcher.sh`) now backs up its layout (dock,
theme, wallpaper) before reinstalling and restores any keys a reinstall wiped.
Installing Novi never touches Clean Home's data.

## Acceptance checklist

- Launch from the Samsung home bar and check the title and icon.
- Test sign-in with the Samsung keyboard, QR pairing, sign-out, and staying
  signed in after relaunching the app and restarting the TV.
- Test arrows/OK across rows, the sidebar, details, seasons and the playlist
  picker. Back should close each layer in turn, and Back at Home should exit.
- Test playback: Play/Pause, the Play/Pause key, FF/RW seek, Stop, captions,
  audio track, Next Episode and resume on another device.
- Switch to another source or app during playback. Playback should pause and
  progress should be saved.
- Compare MP4 and HLS sources. Decoding depends on the TV's media engine.
