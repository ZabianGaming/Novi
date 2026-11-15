import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient } from "../modules/torbox/client.ts";

const record = {
  id: 2225818, name: "Song lWhqORImND0.mp4", download_state: "completed", download_finished: true, airlocked: true,
  created_at: "2026-11-07T01:43:55Z", size: 525659410,
  files: [{ id: 0, short_name: "Song lWhqORImND0.mp4", name: "Song lWhqORImND0.mp4/Song lWhqORImND0.mp4", size: 525659410, mimetype: "video/mp4" }],
};

async function withKey(run) {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "web-test-key";
  try { await run(); } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
}

test("web downloads normalize from webdl/mylist", () => withKey(async () => {
  const paths = [];
  const client = new TorBoxClient(async (url) => { paths.push(new URL(url).pathname); return Response.json({ success: true, data: [record] }); });
  const [download] = await client.listWebDownloads();
  assert.deepEqual(paths, ["/v1/api/webdl/mylist"]);
  assert.equal(download.kind, "web");
  assert.equal(download.id, 2225818);
  assert.equal(download.ready, true);
  assert.equal(download.airlocked, true);
  assert.equal(download.createdAt, "2026-11-07T01:43:55Z");
  assert.equal(download.files[0].name, "Song lWhqORImND0.mp4");
  assert.equal(download.files[0].streamable, true);
}));

test("an empty web download account lists nothing", () => withKey(async () => {
  const client = new TorBoxClient(async () => Response.json({ success: true, data: [] }));
  assert.deepEqual(await client.listWebDownloads(), []);
}));

test("getStreamSource for web uses webdl/requestdl", () => withKey(async () => {
  const requests = [];
  const client = new TorBoxClient(async (url) => {
    const parsed = new URL(url); requests.push(parsed);
    if (parsed.pathname.endsWith("/webdl/mylist")) return Response.json({ success: true, data: record });
    return Response.json({ success: true, data: "https://nexus-1.snam.tb-cdn.io/dl/file.mp4" });
  });
  const source = await client.getStreamSource(2225818, 0, "web");
  assert.equal(source.url.hostname, "nexus-1.snam.tb-cdn.io");
  assert.equal(source.fileName, "Song lWhqORImND0.mp4");
  const link = requests.find((url) => url.pathname.endsWith("requestdl"));
  assert.equal(link.pathname, "/v1/api/webdl/requestdl");
  assert.equal(link.searchParams.get("web_id"), "2225818");
  assert.equal(link.searchParams.get("file_id"), "0");
  assert.equal(link.searchParams.has("torrent_id"), false);
  assert.ok(requests.every((url) => !url.pathname.includes("/torrents/")));
}));

test("web stream links keep the unsafe-destination checks", () => withKey(async () => {
  const client = new TorBoxClient(async (url) => Response.json({ success: true, data: new URL(url).pathname.endsWith("requestdl") ? "https://api.torbox.app/x" : record }));
  await assert.rejects(client.getStreamSource(2225818, 0, "web"), (error) => error.code === "torbox_stream_policy_blocked");
}));

test("getWebDownload returns null when TorBox has no such download", () => withKey(async () => {
  const client = new TorBoxClient(async () => Response.json({ success: false, detail: "Not found" }, { status: 404 }));
  assert.equal(await client.getWebDownload(5), null);
}));

// Observed 2026-11-14: TorBox answers an unknown web download, and an empty list, with this 404.
const notFound = () => Response.json({ success: true, error: "ITEM_NOT_FOUND", detail: "No web downloads found for this user.", data: null }, { status: 404 });

test("an empty web download account lists nothing even when TorBox answers 404", () => withKey(async () => {
  assert.deepEqual(await new TorBoxClient(async () => notFound()).listWebDownloads(), []);
}));

test("a deleted web download is not found", () => withKey(async () => {
  assert.equal(await new TorBoxClient(async () => notFound()).getWebDownload(5), null);
}));

test("web downloads keep an https source link for thumbnails", () => withKey(async () => {
  const records = [{ ...record, original_url: "https://youtu.be/HF5vGPU4vUo" }, { ...record, id: 2, original_url: "javascript:alert(1)" }, { ...record, id: 3 }];
  const [first, second, third] = await new TorBoxClient(async () => Response.json({ success: true, data: records })).listWebDownloads();
  assert.equal(first.sourceUrl, "https://youtu.be/HF5vGPU4vUo");
  assert.equal(second.sourceUrl, null);
  assert.equal(third.sourceUrl, null);
}));

test("web downloads can be converted by TorBox as webdownload streams", () => withKey(async () => {
  const requests = [];
  const client = new TorBoxClient(async (url) => {
    const parsed = new URL(url); requests.push(parsed);
    if (parsed.pathname.endsWith("/webdl/mylist")) return Response.json({ success: true, data: record });
    return Response.json({ success: true, data: { id: 2225818, file_id: 0, hls_url: "https://flux-005.wnam.tb-cdn.io/stream/abc/playlist.m3u8" } });
  });
  const source = await client.getProviderStreamSource(2225818, 0, false, "web");
  assert.equal(source.url.pathname, "/stream/abc/playlist.m3u8");
  const create = requests.find((url) => url.pathname.endsWith("/stream/createstream"));
  assert.equal(create.searchParams.get("type"), "webdownload");
  assert.equal(create.searchParams.get("id"), "2225818");
  assert.ok(!requests.some((url) => url.pathname.includes("/torrents/")), "never looks the file up as a torrent");
}));
