import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient } from "../modules/torbox/client.ts";

async function configured(action) {
  const previous = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = "fixture-key";
  try { await action(); }
  finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
}
const MiB = 1024 * 1024;
const sizeError = error => error.code === "torbox_response_too_large";
const record = id => ({ id, name: `Pack ${id}`, download_finished: true, files: [] });

test("large series metadata retains the requested file and can create its stream/subtitle link", () => configured(async () => {
  const files = Array.from({ length: 3000 }, (_, index) => ({ id: index, name: `${"Season folder/".repeat(35)}Pokemon.S01E01.${index}.mp4`, mimetype: "video/mp4" }));
  files.push({ id: 4000, name: "Pokemon.S05E12.mp4", mimetype: "video/mp4" }, { id: 4001, name: "Pokemon.S05E12.eng.srt" });
  const torrent = { ...record(99), name: "Pokemon S01-S19", files };
  const body = JSON.stringify({ success: true, data: torrent });
  assert.ok(new TextEncoder().encode(body).byteLength > 1_000_000);
  const links = [];
  const client = new TorBoxClient(async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/mylist")) return new Response(body);
    links.push(url.searchParams.get("file_id"));
    return Response.json({ success: true, data: "https://cdn.example.com/selected-file" });
  });
  assert.equal((await client.getDownload(99)).files.find(file => file.id === 4000).name, "Pokemon.S05E12.mp4");
  assert.equal((await client.getStreamSource(99, 4000)).fileName, "Pokemon.S05E12.mp4");
  assert.equal((await client.getEnglishSubtitleSource(99, 4000)).name, "Pokemon.S05E12.eng.srt");
  assert.deepEqual(links, ["4000", "4001"]);
  await assert.rejects(client.getStreamSource(99, 9000), error => error.code === "torbox_file_not_found");
  assert.equal(links.length, 2, "missing files must never request a playback link");
}));

test("oversized account pages shrink at the same offset, then continue without losing records", () => configured(async () => {
  const pages = []; let cancelled = 0;
  const client = new TorBoxClient(async input => {
    const url = new URL(input), limit = Number(url.searchParams.get("limit")), offset = Number(url.searchParams.get("offset"));
    pages.push([limit, offset]);
    if (limit > 250) return new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: { "content-length": String(9 * MiB) } });
    return Response.json({ success: true, data: offset === 0 ? Array.from({ length: 250 }, (_, index) => record(index + 1)) : [record(251)] });
  });
  const downloads = await client.listDownloads();
  assert.deepEqual(pages, [[1000, 0], [500, 0], [250, 0], [250, 250]]);
  assert.equal(cancelled, 2);
  assert.deepEqual(downloads.map(row => row.id), Array.from({ length: 251 }, (_, index) => index + 1));
}));

for (const header of [undefined, "1"]) test(`chunked metadata stops at the byte cap with content-length ${header ?? "absent"}`, () => configured(async () => {
  let pulled = 0, cancelled = false;
  const chunk = new Uint8Array(MiB).fill(32);
  const client = new TorBoxClient(async () => new Response(new ReadableStream({
    pull(controller) { pulled++; controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 }), { headers: header ? { "content-length": header } : {} }));
  await assert.rejects(client.getDownload(99), sizeError);
  assert.equal(cancelled, true); assert.equal(pulled, 9);
}));

test("control responses keep the original small cap, counted in UTF-8 bytes", () => configured(async () => {
  const client = new TorBoxClient(async () => Response.json({ success: true, data: "é".repeat(600_000) }));
  await assert.rejects(client.health(), sizeError);
}));

test("UTF-8 characters survive chunk boundaries in torrent names", () => configured(async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ success: true, data: { ...record(99), name: "Pokémon" } }));
  const client = new TorBoxClient(async () => new Response(new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
    controller.close();
  } })));
  assert.equal((await client.getDownload(99)).name, "Pokémon");
}));

test("an oversized single torrent still fails at a hard limit instead of silently truncating files", () => configured(async () => {
  const limits = [];
  const client = new TorBoxClient(async input => {
    limits.push(Number(new URL(input).searchParams.get("limit")));
    return new Response("", { headers: { "content-length": String(9 * MiB) } });
  });
  await assert.rejects(client.listDownloads(), sizeError);
  assert.deepEqual(limits, [1000, 500, 250, 125, 62, 31, 15, 7, 3, 1]);
}));

test("authentication and rate-limit failures do not trigger pagination retries", () => configured(async () => {
  for (const status of [401, 429]) {
    let calls = 0;
    const client = new TorBoxClient(async () => { calls++; return Response.json({ success: false }, { status }); });
    await assert.rejects(client.listDownloads(), error => error.code === (status === 401 ? "torbox_auth_failed" : "torbox_request_failed"));
    assert.equal(calls, 1);
  }
}));

test("account metadata has a cumulative bound even when each page fits", () => configured(async () => {
  let calls = 0;
  const client = new TorBoxClient(async () => {
    calls++;
    return Response.json({ success: true, data: Array.from({ length: 1000 }, (_, index) => record(index + calls * 1000)), extra: " ".repeat(7 * MiB) });
  });
  await assert.rejects(client.listDownloads(), error => error.code === "torbox_listing_incomplete");
  assert.equal(calls, 5);
}));

test("adaptive pagination has a request budget and never returns an incomplete account as complete", () => configured(async () => {
  let calls = 0;
  const client = new TorBoxClient(async input => {
    calls++;
    const url = new URL(input);
    if (Number(url.searchParams.get("limit")) > 1) return new Response("", { headers: { "content-length": String(9 * MiB) } });
    return Response.json({ success: true, data: [record(Number(url.searchParams.get("offset")) + 1)] });
  });
  await assert.rejects(client.listDownloads(), error => error.code === "torbox_listing_incomplete");
  assert.equal(calls, 200);
}));

test("ignored pagination and interrupted bodies fail explicitly", () => configured(async () => {
  const ignored = new TorBoxClient(async () => Response.json({ success: true, data: Array.from({ length: 1001 }, (_, index) => record(index + 1)) }));
  await assert.rejects(ignored.listDownloads(), error => error.code === "torbox_listing_incomplete");
  const interrupted = new TorBoxClient(async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("Disconnected")); } })));
  await assert.rejects(interrupted.getDownload(99), error => error.code === "torbox_unavailable");
}));
