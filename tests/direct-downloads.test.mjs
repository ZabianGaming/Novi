import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { TorBoxClient, TorBoxClientError } from "../modules/torbox/client.ts";
import { directDownload } from "../modules/downloads/direct.ts";

const key = "direct-download-fixture-secret";
function client({ ready = true, files = [{ id: 0, name: "Folder/Original.mkv", mimetype: "video/x-matroska", size: 1234 }], link = "https://cdn.example.net/Original.mkv?signature=private" } = {}) {
  return new TorBoxClient(async input => String(input).includes("/mylist?")
    ? Response.json({ success: true, data: [{ id: 5, name: "Original", download_finished: ready, files }] })
    : Response.json({ success: true, data: link }));
}
test("direct downloads preserve original filename/size and hand off without fetching media", async () => {
  const previous = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = key;
  try {
    assert.deepEqual(await directDownload("/watch/5/0?name=Original", client()), {
      fileHref: "https://cdn.example.net/Original.mkv?signature=private", fileName: "Original.mkv", size: 1234, delivery: "torbox-direct",
    });
    for (const href of ["https://attacker.example/file", "/watch/local/asset", "/watch/5/0/extra", "/watch/9007199254740993/0", null]) {
      await assert.rejects(directDownload(href, client()), error => error.status === 400);
    }
    await assert.rejects(directDownload("/watch/5/2", client()), error => error.status === 404);
    await assert.rejects(directDownload("/watch/5/0", client({ ready: false })), error => error.status === 409);
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});
test("direct download issuance enforces credential policy and safe destinations", async () => {
  const previous = process.env.TORBOX_API_KEY, exposure = process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
  process.env.TORBOX_API_KEY = key; delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
  try {
    await assert.rejects(directDownload("/watch/5/0", client({ link: `https://storage.tb-cdn.io/file?token=${key}` })), error => error.code === "torbox_direct_credential_required");
    for (const link of ["http://cdn.example/file", "https://127.0.0.1/file", "https://api.torbox.app/file"]) {
      await assert.rejects(directDownload("/watch/5/0", client({ link })), error => error.code === "torbox_stream_policy_blocked");
    }
    process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = "true";
    assert.equal((await directDownload("/watch/5/0", client({ link: `https://storage.tb-cdn.io/file?token=${key}` }))).delivery, "torbox-direct");
  } finally {
    if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous;
    if (exposure === undefined) delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE; else process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = exposure;
  }
});

let actor = null, failure = null, calls = 0;
const original = await readFile(new URL("../app/api/v1/downloads/direct/route.ts", import.meta.url), "utf8");
const source = original
  .replace('import { getNoviUser } from "@/modules/accounts/supabase-server";', 'const getNoviUser = () => globalThis.__directDownloadFixture.actor();')
  .replace('import { directDownload } from "@/modules/downloads/direct";', 'const directDownload = () => globalThis.__directDownloadFixture.download();')
  .replace('"@/modules/torbox/client"', JSON.stringify(new URL("../modules/torbox/client.ts", import.meta.url).href));
const { POST } = await import(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText).toString("base64")}`);
test("route requires login, rejects malformed JSON, never caches URLs and sanitizes failures", async () => {
  globalThis.__directDownloadFixture = { actor: () => actor, download: () => { calls++; if (failure) throw failure; return { fileHref: "https://cdn.example/file" }; } };
  const request = body => new Request("https://novi.example/api/v1/downloads/direct", { method: "POST", body });
  try {
    assert.equal((await POST(request('{}'))).status, 401); assert.equal(calls, 0);
    actor = { id: "alice" };
    assert.equal((await POST(request('broken'))).status, 400);
    const response = await POST(request('{"href":"/watch/5/0"}'));
    assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    failure = new Error("provider leaked secret");
    const failed = await POST(request('{}'));
    assert.equal(failed.status, 503); assert.doesNotMatch(await failed.text(), /leaked secret/);
    failure = new TorBoxClientError("provider leaked secret", 404, "torbox_request_failed");
    assert.doesNotMatch(await (await POST(request('{}'))).text(), /leaked secret/);
  } finally { delete globalThis.__directDownloadFixture; actor = null; failure = null; }
});
