# Novi Windows installer

The installer is a 64-bit, machine-wide Inno Setup package. It installs Novi as
the automatically starting `NoviMediaServer` Windows service and includes
verified Node.js, FFmpeg, FFprobe, and WinSW binaries. No Node or FFmpeg install
is required on the destination computer.

## Build locally on Windows

Prerequisites:

- Node.js 22.13 or newer
- Inno Setup 6 or 7, including `ISCC.exe`
- internet access for the first artifact download

From PowerShell in the repository root:

```powershell
npm run build:windows
```

The result and its SHA-256 file are written to `outputs\windows`. Downloads are
cached in `work\windows-cache`; every cached or downloaded file is checked
against the pinned checksum on every build. The build starts with `npm ci`,
creates vinext's standalone production output, adds the media worker and local
SQLite runtime, prepares the verified Windows payload, and compiles `Novi.iss`.

When dependencies were already installed exactly from `package-lock.json`:

```powershell
./installer/windows/build.ps1 -SkipNpmCi
```

To use an Inno Setup signing tool already configured on the build machine:

```powershell
./installer/windows/build.ps1 -SignToolName novi-signing
```

## Build through GitHub Actions

Run the **Windows installer** workflow manually, or push a tag matching `v*`.
The workflow builds on `windows-latest` and publishes the installer and checksum
as a workflow artifact. Source code, environment files, and API credentials are
never included in that artifact.

## Installed layout

- Program files and bundled runtimes: `C:\Program Files\Novi`
- Configuration and SQLite database: `C:\ProgramData\Novi`
- Default media library: `C:\ProgramData\Novi\library`
- Rolling service logs: `C:\ProgramData\Novi\logs`
- Browser URL: `http://localhost:3000`

The installer creates a private-network firewall rule for TCP port 3000. It
does not open Novi to public network profiles. Configuration, database, logs,
and media remain in ProgramData during upgrades and after uninstall so an
accidental uninstall cannot delete the library.

After first installation, open Novi and use **Settings → Setup** for provider,
metadata, subtitle, account, and invitation credentials. Novi encrypts these in
its database and never returns secret values to the browser. The installer has
already generated the machine-level encryption and media-worker bootstrap
secrets in `C:\ProgramData\Novi\.env`.

Edit that file only for library paths, executable paths, bootstrap secrets, or
other service-level values. Apply manual file changes from elevated PowerShell:

```powershell
Restart-Service NoviMediaServer
```

The service uses LocalSystem by default. If a library is on a UNC share, change
the service to a Windows account that has access to that share; LocalSystem does
not automatically inherit the interactive user's network credentials.

## Updating pinned runtimes

Runtime URLs and SHA-256 values are intentionally explicit near the top of
`build.ps1`. To update Node, FFmpeg, or WinSW, change both the version/URL and
checksum in the same review. A mismatched artifact fails the build before it is
copied into the installer.
