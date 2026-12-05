import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const [builder, installer, service, workflow, packageJson] = await Promise.all([
  readFile("installer/windows/build.ps1", "utf8"),
  readFile("installer/windows/Novi.iss", "utf8"),
  readFile("installer/windows/Novi.Service.xml", "utf8"),
  readFile(".github/workflows/windows-installer.yml", "utf8"),
  readFile("package.json", "utf8").then(JSON.parse),
]);

test("the Windows installer build is a first-class repeatable command", () => {
  assert.equal(packageJson.scripts["build:windows"], "powershell -NoProfile -ExecutionPolicy Bypass -File installer/windows/build.ps1");
  assert.match(packageJson.scripts["build:standalone"], /NOVI_STANDALONE=1/);
  assert.match(builder, /Get-FileHash -Algorithm SHA256/);
  assert.match(builder, /\$nodeVersion = "22\.23\.2"/);
  assert.match(builder, /\$nodeArchive = "node-v\$nodeVersion-win-x64\.zip"/);
  assert.match(builder, /ffmpeg-8\.1\.2-essentials_build\.zip/);
  assert.match(builder, /WinSW-x64-2\.12\.0\.exe/);
});

test("the installer creates a durable automatic service without deleting user data", () => {
  assert.match(service, /<id>NoviMediaServer<\/id>/);
  assert.match(service, /<startmode>Automatic<\/startmode>/);
  assert.match(service, /<onfailure action="restart"/);
  assert.match(installer, /\{commonappdata\}\\Novi/);
  assert.doesNotMatch(installer, /DelTree|RemoveDir|deleteafterinstall/);
  assert.match(installer, /localport=3000 profile=private/);
});

test("CI can build and retain the same installer artifact", () => {
  assert.match(workflow, /runs-on: windows-latest/);
  assert.match(workflow, /installer\/windows\/build\.ps1 -SkipNpmCi/);
  assert.match(workflow, /outputs\/windows\/\*\.exe/);
  assert.match(workflow, /outputs\/windows\/\*\.sha256/);
});
