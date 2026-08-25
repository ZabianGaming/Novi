param(
  [string]$OutputDirectory = "",
  [switch]$SkipNpmCi,
  [string]$SignToolName = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$package = Get-Content -Raw (Join-Path $root "package.json") | ConvertFrom-Json
$version = $package.version
$workRoot = Join-Path $root "work\windows-installer"
$cacheRoot = Join-Path $root "work\windows-cache"
$payload = Join-Path $workRoot "payload"
$output = if ($OutputDirectory) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory) } else { Join-Path $root "outputs\windows" }

$nodeVersion = "22.23.2"
$nodeArchive = "node-v$nodeVersion-win-x64.zip"
$nodeUrl = "https://nodejs.org/download/release/v$nodeVersion/$nodeArchive"
$nodeSha256 = "1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97"
$ffmpegArchive = "ffmpeg-8.1.2-essentials_build.zip"
$ffmpegUrl = "https://www.gyan.dev/ffmpeg/builds/packages/$ffmpegArchive"
$ffmpegSha256 = "db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec"
$winSwUrl = "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe"
$winSwSha256 = "05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da"

function Get-VerifiedFile([string]$Url, [string]$Destination, [string]$Sha256) {
  if (-not (Test-Path -LiteralPath $Destination)) { Invoke-WebRequest -Uri $Url -OutFile $Destination }
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Destination).Hash.ToLowerInvariant()
  if ($actual -ne $Sha256) { throw "Checksum mismatch for $Destination. Expected $Sha256, received $actual." }
}

function Copy-DirectoryContents([string]$Source, [string]$Destination) {
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  Copy-Item -Recurse -Force -Path (Join-Path $Source "*") -Destination $Destination
}

if ($env:OS -ne "Windows_NT") { throw "The .exe installer must be built on Windows. Use the GitHub Actions workflow from macOS or Linux." }
New-Item -ItemType Directory -Force -Path $workRoot, $cacheRoot, $output | Out-Null
if (Test-Path -LiteralPath $payload) { Remove-Item -Recurse -Force -LiteralPath $payload }
New-Item -ItemType Directory -Force -Path $payload | Out-Null

Push-Location $root
try {
  if (-not $SkipNpmCi) { & npm.cmd ci; if ($LASTEXITCODE -ne 0) { throw "npm ci failed." } }
  & npm.cmd run build:standalone
  if ($LASTEXITCODE -ne 0) { throw "The standalone Novi build failed." }
} finally { Pop-Location }

$nodeZip = Join-Path $cacheRoot $nodeArchive
$ffmpegZip = Join-Path $cacheRoot $ffmpegArchive
$winSwExe = Join-Path $cacheRoot "WinSW-x64-2.12.0.exe"
Get-VerifiedFile $nodeUrl $nodeZip $nodeSha256
Get-VerifiedFile $ffmpegUrl $ffmpegZip $ffmpegSha256
Get-VerifiedFile $winSwUrl $winSwExe $winSwSha256

$nodeExpanded = Join-Path $workRoot "node"
$ffmpegExpanded = Join-Path $workRoot "ffmpeg"
foreach ($directory in @($nodeExpanded, $ffmpegExpanded)) {
  if (Test-Path -LiteralPath $directory) { Remove-Item -Recurse -Force -LiteralPath $directory }
  New-Item -ItemType Directory -Force -Path $directory | Out-Null
}
Expand-Archive -LiteralPath $nodeZip -DestinationPath $nodeExpanded
Expand-Archive -LiteralPath $ffmpegZip -DestinationPath $ffmpegExpanded

Copy-DirectoryContents (Join-Path $root "dist\standalone") (Join-Path $payload "app")
Copy-DirectoryContents (Join-Path $root "services") (Join-Path $payload "app\services")
& node (Join-Path $root "scripts\copy-runtime-dependencies.mjs") (Join-Path $payload "app\node_modules") "@vitejs/plugin-react" "@vitejs/plugin-rsc" "react" "react-dom" "react-server-dom-webpack" "vite"
if ($LASTEXITCODE -ne 0) { throw "Copying standalone runtime dependencies failed." }
Copy-Item -Force (Join-Path $PSScriptRoot "novi-service.mjs") (Join-Path $payload "app\novi-service.mjs")
Copy-Item -Force (Join-Path $PSScriptRoot "windows-web.mjs") (Join-Path $payload "app\windows-web.mjs")
New-Item -ItemType Directory -Force -Path (Join-Path $payload "runtime"), (Join-Path $payload "tools\licenses") | Out-Null
$nodeRoot = Get-ChildItem -Directory $nodeExpanded | Select-Object -First 1
Copy-Item -Force (Join-Path $nodeRoot.FullName "node.exe") (Join-Path $payload "runtime\node.exe")
Copy-Item -Force (Join-Path $nodeRoot.FullName "LICENSE") (Join-Path $payload "runtime\LICENSE")
$ffmpegExe = Get-ChildItem -Recurse -File $ffmpegExpanded -Filter "ffmpeg.exe" | Select-Object -First 1
$ffprobeExe = Get-ChildItem -Recurse -File $ffmpegExpanded -Filter "ffprobe.exe" | Select-Object -First 1
if (-not $ffmpegExe -or -not $ffprobeExe) { throw "The verified FFmpeg archive did not contain ffmpeg.exe and ffprobe.exe." }
Copy-Item -Force $ffmpegExe.FullName (Join-Path $payload "tools\ffmpeg.exe")
Copy-Item -Force $ffprobeExe.FullName (Join-Path $payload "tools\ffprobe.exe")
$ffmpegLicense = Get-ChildItem -Recurse -File $ffmpegExpanded | Where-Object { $_.Name -match '^LICENSE(\.txt)?$' } | Select-Object -First 1
if ($ffmpegLicense) { Copy-Item -Force $ffmpegLicense.FullName (Join-Path $payload "tools\licenses\FFmpeg-LICENSE.txt") }
Copy-Item -Force $winSwExe (Join-Path $payload "Novi.Service.exe")
Copy-Item -Force (Join-Path $PSScriptRoot "Novi.Service.xml") (Join-Path $payload "Novi.Service.xml")
Copy-Item -Force (Join-Path $PSScriptRoot "configure.ps1") (Join-Path $payload "configure.ps1")
Copy-Item -Force (Join-Path $PSScriptRoot "open-novi.cmd") (Join-Path $payload "open-novi.cmd")
Copy-Item -Force (Join-Path $PSScriptRoot "THIRD_PARTY_NOTICES.md") (Join-Path $payload "THIRD_PARTY_NOTICES.md")

$isccCandidates = @(
  (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
  (Join-Path $env:ProgramFiles "Inno Setup 7\ISCC.exe"),
  (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe")
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
$iscc = $isccCandidates | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 or 7 is required. Install it, then rerun npm run build:windows." }

$arguments = @("/DSourceRoot=$payload", "/DAppVersion=$version", "/O$output")
if ($SignToolName) { $arguments += "/DSignToolName=$SignToolName" }
$arguments += (Join-Path $PSScriptRoot "Novi.iss")
& $iscc @arguments
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed." }

$installer = Join-Path $output "Novi-$version-windows-x64-setup.exe"
if (-not (Test-Path -LiteralPath $installer)) { throw "Expected installer was not created: $installer" }
$installerHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant()
$hashEncoding = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$installer.sha256", "$installerHash  $([IO.Path]::GetFileName($installer))`n", $hashEncoding)
Write-Host "Created $installer"
Write-Host "SHA-256 $installerHash"
