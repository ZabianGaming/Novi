param(
  [Parameter(Mandatory = $true)][string]$InstallRoot,
  [Parameter(Mandatory = $true)][string]$DataRoot
)

$ErrorActionPreference = "Stop"
$libraryRoot = Join-Path $DataRoot "library"
$logsRoot = Join-Path $DataRoot "logs"
$environmentFile = Join-Path $DataRoot ".env"

New-Item -ItemType Directory -Force -Path $DataRoot, $libraryRoot, $logsRoot | Out-Null

function New-Secret([int]$Bytes = 32) {
  $buffer = New-Object byte[] $Bytes
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($buffer) } finally { $generator.Dispose() }
  return [Convert]::ToBase64String($buffer).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}

function Escape-EnvValue([string]$Value) {
  return '"' + $Value.Replace('"', '\"') + '"'
}

$required = [ordered]@{
  "NODE_ENV" = "production"
  "NOVI_PUBLIC_URL" = "http://localhost:3000"
  "NOVI_SERVER_ID" = "novi-windows"
  "NOVI_SERVER_ACCESS_CODE" = (New-Secret 18)
  "NOVI_MEDIA_WORKER_TOKEN" = (New-Secret 32)
  "NOVI_CONFIG_ENCRYPTION_KEY" = (New-Secret 32)
  "NOVI_LIBRARY_ROOT" = $libraryRoot
  "NOVI_FFMPEG_PATH" = (Join-Path $InstallRoot "tools\ffmpeg.exe")
  "NOVI_FFPROBE_PATH" = (Join-Path $InstallRoot "tools\ffprobe.exe")
  "NOVI_APP_URL" = "http://127.0.0.1:3000"
  "NOVI_MEDIA_WORKER_URL" = "http://127.0.0.1:3101"
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path -LiteralPath $environmentFile)) {
  $lines = @("# Novi Windows service configuration. Preserved during upgrades and uninstall.")
  foreach ($item in $required.GetEnumerator()) { $lines += "$($item.Key)=$(Escape-EnvValue $item.Value)" }
  [IO.File]::WriteAllLines($environmentFile, $lines, $utf8NoBom)
} else {
  $current = [IO.File]::ReadAllText($environmentFile)
  $append = @()
  foreach ($item in $required.GetEnumerator()) {
    if ($current -notmatch "(?m)^$([Regex]::Escape($item.Key))=") { $append += "$($item.Key)=$(Escape-EnvValue $item.Value)" }
  }
  if ($append.Count -gt 0) { [IO.File]::AppendAllLines($environmentFile, $append, $utf8NoBom) }
}
