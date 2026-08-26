import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posix } from "node:path";
import { inspectBase, isSystemPath } from "../services/library-roots.mjs";

test("system directories are never acceptable as a library base", () => {
  for (const path of ["/", "/etc", "/usr", "/bin", "/sbin", "/boot", "/dev", "/proc", "/sys", "/System", "/Library", "/Applications"]) {
    assert.equal(isSystemPath(path, { pathApi: posix, platform: "linux", environment: {} }), true, `${path} should be refused`);
  }
});

test("a subdirectory of a system directory is still refused", () => {
  assert.equal(isSystemPath("/etc/novi", { pathApi: posix, platform: "linux", environment: {} }), true);
  assert.equal(isSystemPath("/usr/local/media", { pathApi: posix, platform: "linux", environment: {} }), true);
});

test("an ordinary media path is not a system path", () => {
  // /var is intentionally allowed: /var/lib is a normal data location on Linux,
  // and macOS puts temporary directories under it.
  assert.equal(isSystemPath("/var/lib/media", { pathApi: posix, platform: "linux", environment: {} }), false);
  assert.equal(isSystemPath("/mnt/media", { pathApi: posix, platform: "linux", environment: {} }), false);
  assert.equal(isSystemPath("/Volumes/Big Disk/media", { pathApi: posix, platform: "linux", environment: {} }), false);
  assert.equal(isSystemPath("/home/matt/media", { pathApi: posix, platform: "linux", environment: {} }), false);
});

test("a real writable directory is accepted", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  try {
    const verdict = await inspectBase(base);
    assert.equal(verdict.absolute, true);
    assert.equal(verdict.exists, true);
    assert.equal(verdict.writable, true);
    assert.equal(verdict.allowed, true);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a directory that does not exist is refused rather than created", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  try {
    const verdict = await inspectBase(join(base, "not-here"));
    assert.equal(verdict.exists, false);
    assert.equal(verdict.allowed, false);
    assert.match(verdict.detail, /does not exist/i);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a file is not a directory and is refused", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  const target = join(base, "a-file.txt");
  await writeFile(target, "not a directory");
  try {
    const verdict = await inspectBase(target);
    assert.equal(verdict.allowed, false);
    assert.match(verdict.detail, /directory/i);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a relative path is refused", async () => {
  const verdict = await inspectBase("media/library");
  assert.equal(verdict.absolute, false);
  assert.equal(verdict.allowed, false);
  assert.match(verdict.detail, /absolute/i);
});

test("an empty base is allowed and means the worker default", async () => {
  const verdict = await inspectBase("");
  assert.equal(verdict.allowed, true);
  assert.match(verdict.detail, /default/i);
});
