import assert from "node:assert/strict";
import test from "node:test";
import { StartupRecovery } from "../app/watch/startup-recovery.ts";
import { hevcCodecFromInit } from "../modules/playback/hls-codecs.ts";
import { problemFor } from "../modules/http/problem.ts";

test("metadata and play events without decoded progress cannot reset reconnect limits", () => {
  const recovery = new StartupRecovery();
  for (const expected of [1000, 2000, 4000, 8000, 8000]) {
    recovery.beginAttempt();
    recovery.observe(0, false, false); recovery.observe(0, true, false);
    assert.equal(recovery.nextDelay(), expected);
  }
  assert.equal(recovery.nextDelay(), null); assert.equal(recovery.terminal, true);
  for (let position = 0; position < 5; position++) recovery.observe(position, true, false);
  assert.equal(recovery.nextDelay(), null, "late media events cannot clear a terminal failure");
});

test("seeking is not successful playback; real advancing playback resets reconnect budget", () => {
  const recovery = new StartupRecovery(); recovery.nextDelay(); recovery.nextDelay();
  recovery.observe(0, true, false); recovery.observe(100, true, true);
  recovery.observe(200, true, false);
  assert.equal(recovery.attempts, 2);
  for (const position of [201, 201, 202, 203]) recovery.observe(position, true, false);
  assert.equal(recovery.attempts, 0);
  recovery.fail(); assert.equal(recovery.nextDelay(), null);
});

function init(profileByte = 2) {
  const bytes = new Uint8Array(31); const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length); bytes.set([104, 118, 99, 67], 4);
  bytes[8] = 1; bytes[9] = profileByte; view.setUint32(10, 0x20000000);
  bytes[14] = 0xB0; bytes[20] = 120;
  return bytes;
}
test("HEVC playlists advertise the actual Main 10 profile, compatibility bits, level and constraints", () => {
  assert.equal(hevcCodecFromInit(init()), "hvc1.2.4.L120.B0");
  assert.equal(hevcCodecFromInit(init(0x62)), "hvc1.A2.4.H120.B0");
  assert.equal(hevcCodecFromInit(init().slice(0, 30)), null);
  const corrupt = init(); new DataView(corrupt.buffer).setUint32(0, 500);
  assert.equal(hevcCodecFromInit(corrupt), null);
  assert.equal(hevcCodecFromInit(new Uint8Array(1_048_577)), null);
});


test("the HEVC master uses muxed codec facts before Safari chooses a rendition", async () => {
  const { readFile } = await import("node:fs/promises");
  const { default: ts } = await import("typescript");
  let source = await readFile(new URL("../app/api/v1/playback/sessions/[id]/master.m3u8/route.ts", import.meta.url), "utf8");
  source = source.replace(/^import .*;\r?$/gm, "");
  source = `const { hevcCodecFromInit, transcodeArtifact, authorizedDelivery, getRuntimeBindings, problemFor } = globalThis.__hlsMasterFixture;\n${source}`;
  const calls = [];
  const original = globalThis.__hlsMasterFixture;
  globalThis.__hlsMasterFixture = {
    hevcCodecFromInit,
    problemFor,
    getRuntimeBindings: () => ({ DB: {} }),
    authorizedDelivery: async () => ({ session: { transcodeJobId: "fixture", plan: { signature: "a".repeat(64), video: { codec: "hevc" }, audio: { codec: "aac" }, renditions: [], maxBitRate: 20_000_000 } } }),
    transcodeArtifact: async (_signature, file) => { calls.push(file); return file === "init.mp4" ? new Response(init()) : new Response("#EXTM3U\n"); }
  };
  try {
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const { GET } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
    const response = await GET(new Request("https://novi.test/master.m3u8?token=fixture"), { params: Promise.resolve({ id: "session_fixture" }) });
    assert.equal(response.status, 200);
    const manifest = await response.text();
    assert.match(manifest, /CODECS="hvc1.2.4.L120.B0,mp4a.40.2"/);
    assert.match(manifest, /hls\/source\/index.m3u8\?token=fixture/);
    assert.doesNotMatch(manifest, /RESOLUTION=/, "do not advertise a guessed 1080p size for copied video");
    assert.deepEqual(calls, ["index.m3u8", "init.mp4"]);
  } finally { globalThis.__hlsMasterFixture = original; }
});
