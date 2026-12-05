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

test("the default fetch is called without the TorBox client as its receiver", () => withKey(async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async function () {
      assert.equal(this, undefined);
      return Response.json({ success: true, data: [] });
    };
    assert.deepEqual(await new TorBoxClient().listWebDownloads(), []);
  } finally { globalThis.fetch = original; }
}));

test("YouTube submissions send only a canonical form-encoded link and return the provider ID", () => withKey(async () => {
  const replies = [{ webdownload_id: "42", auth_id: "provider-private" }, { webdownload_id: 43 }, { webdownload_id: "invalid" }, null];
  const client = new TorBoxClient(async (url, init) => {
    assert.equal(new URL(url).pathname, "/v1/api/webdl/createwebdownload");
    const request = new Request(url, init);
    assert.equal(request.method, "POST");
    assert.match(request.headers.get("content-type"), /^application\/x-www-form-urlencoded/);
    assert.deepEqual([...await request.formData()], [["link", "https://www.youtube.com/watch?v=HF5vGPU4vUo"]]);
    return Response.json({ success: true, data: replies.shift() });
  });
  assert.deepEqual(await client.createWebDownload("https://youtu.be/HF5vGPU4vUo?si=x&t=5"), { webId: 42 });
  assert.deepEqual(await client.createWebDownload("https://www.youtube.com/watch?v=HF5vGPU4vUo&list=abc#fragment"), { webId: 43 });
  assert.deepEqual(await client.createWebDownload("https://www.youtube.com/shorts/HF5vGPU4vUo"), { webId: null });
  assert.deepEqual(await client.createWebDownload("https://m.youtube.com/embed/HF5vGPU4vUo"), { webId: null });
  assert.equal(replies.length, 0);
}));

test("invalid or ambiguous links never reach TorBox", () => withKey(async () => {
  const client = new TorBoxClient(async () => assert.fail("unexpected TorBox request"));
  for (const link of [
    "https://www.youtube.com/playlist?list=PL1", "https://www.youtube.com/channel/UC123",
    "https://www.youtube.com.evil.test/watch?v=HF5vGPU4vUo", "http://youtu.be/HF5vGPU4vUo",
    "https://evil.test@youtu.be/HF5vGPU4vUo", "https://youtu.be:8443/HF5vGPU4vUo",
    "https://www.youtube.com/watch?v=HF5vGPU4vUo&v=LrAtBtQnvCE", "https://youtu.be/HF5vGPU4vUo/other",
  ]) await assert.rejects(client.createWebDownload(link), { code: "invalid_youtube_url", status: 400 });
}));

test("a web submission exposes the provider cooldown without retrying a write", () => withKey(async () => {
  let calls = 0;
  const client = new TorBoxClient(async () => {
    calls++;
    return new Response("Too many requests", { status: 429, headers: { "retry-after": "120" } });
  });
  await assert.rejects(client.createWebDownload("https://youtu.be/HF5vGPU4vUo"), { status: 429, retryAfter: 120 });
  assert.equal(calls, 1);
}));

test("only an identifiable, complete web queue can clear an earlier submission", () => withKey(async () => {
  const replies = [[], [{ link: "https://youtu.be/YE7VzlLtp-4" }], [{ link: "https://www.youtube.com/watch?v=HF5vGPU4vUo" }], [{ id: 1 }]];
  const client = new TorBoxClient(async url => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/v1/api/queued/getqueued");
    assert.equal(parsed.searchParams.get("type"), "webdl");
    return Response.json({ success: true, data: replies.shift() });
  });
  for (const expected of [false, false, true, true]) assert.equal(await client.webDownloadMayBeQueued("HF5vGPU4vUo"), expected);
}));

test("web AirLock uses the correct edit and confirms fresh account metadata", () => withKey(async () => {
  let pending = false, reflected = false, writes = 0;
  const client = new TorBoxClient(async (url, init) => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith("/user/stats")) return Response.json({ success: true, data: { general: { airlock_storage_limit: record.size + 1, airlocked_downloads: 0 } } });
    if (endpoint.pathname.endsWith("/webdl/editwebdownload")) {
      assert.equal(init.method, "PUT");
      assert.deepEqual(JSON.parse(init.body), { webdl_id: record.id, airlocked: !reflected });
      pending = true;
      writes++;
      return Response.json({ success: true });
    }
    assert.equal(endpoint.pathname, "/v1/api/webdl/mylist");
    assert.equal(endpoint.searchParams.get("id"), null);
    assert.equal(endpoint.searchParams.get("bypass_cache"), "true");
    return Response.json({ success: true, data: [{ ...record, airlocked: reflected }] });
  });
  assert.equal((await client.setWebAirlocked(record.id, true)).airlockPending, true);
  assert.equal(pending, true);
  reflected = true;
  assert.equal((await client.setWebAirlocked(record.id, true)).airlocked, true);
  assert.equal(writes, 1);
  assert.equal((await client.setWebAirlocked(record.id, false)).airlockPending, true);
  assert.equal(writes, 2);
}));

test("web AirLock blocks an unready download or insufficient quota before editing", () => withKey(async () => {
  let ready = false;
  const client = new TorBoxClient(async url => {
    assert.doesNotMatch(url, /editwebdownload/);
    if (url.includes("/user/stats")) return Response.json({ success: true, data: { general: { airlock_storage_limit: record.size, airlocked_downloads: 1 } } });
    return Response.json({ success: true, data: [{ ...record, download_state: ready ? "completed" : "downloading", download_finished: ready, airlocked: false }] });
  });
  await assert.rejects(client.setWebAirlocked(record.id, true), { code: "airlock_not_ready" });
  ready = true;
  await assert.rejects(client.setWebAirlocked(record.id, true), { code: "airlock_too_large" });
}));

test("a new web item can be saved before it appears in the account listing", () => withKey(async () => {
  let writes = 0, airlocked = false;
  const client = new TorBoxClient(async (url, init) => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith("/user/stats")) return Response.json({ success: true, data: { general: { airlock_storage_limit: record.size + 1, airlocked_downloads: 0 } } });
    if (endpoint.pathname.endsWith("/webdl/editwebdownload")) {
      assert.deepEqual(JSON.parse(init.body), { webdl_id: record.id, airlocked: true });
      writes++;
      airlocked = true;
      return Response.json({ success: true });
    }
    assert.equal(endpoint.pathname, "/v1/api/webdl/mylist");
    return Response.json({ success: true, data: endpoint.searchParams.get("id") === String(record.id) ? { ...record, airlocked } : [] });
  });
  assert.equal((await client.setWebAirlocked(record.id, true)).airlockPending, true);
  assert.equal((await client.setWebAirlocked(record.id, true)).airlockPending, true);
  assert.equal(writes, 1);
}));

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
