import assert from "node:assert/strict";
import {test} from "node:test";
import {TorBoxClient} from "../modules/torbox/client.ts";

test("an emptied TorBox account is a cache miss, including lookup of a deleted stream", async () => {
  const previous = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = "fixture-key";
  try {
    for (const status of [200, 404]) {
      let calls = 0;
      const client = new TorBoxClient(async () => {
        calls++;
        return Response.json({ success: false, error: "NO_TORRENTS", detail: "No torrents found for this user." }, { status });
      });
      assert.deepEqual(await client.listDownloads(), []);
      assert.equal(await client.getDownload(99), null);
      await assert.rejects(client.getStreamSource(99, 1), error => error.status === 404 && error.code === "torbox_file_not_found");
      assert.equal(calls, 3, "deleted streams must not request a signed download URL");
    }
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("TorBox empty-list handling preserves authentication errors, outages and unrelated failures", async () => {
  const previous = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = "fixture-key";
  try {
    for (const [status, detail, expected] of [[401, "No torrents found for this user.", 502], [403, "No torrents found for this user.", 502], [500, "No torrents found for this user.", 500], [200, "Provider failed", 502]]) {
      const client = new TorBoxClient(async () => Response.json({ success: false, detail }, { status }));
      await assert.rejects(client.listDownloads(), error => error.status === expected);
    }
    const client = new TorBoxClient(async () => Response.json({ success: false, detail: "No torrents found for this user." }));
    await assert.rejects(client.health(), error => error.status === 502);
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("a requested torrent cannot resolve to another account item", async () => {
  const previous = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = "fixture-key";
  try {
    const client = new TorBoxClient(async () => Response.json({ success: true, data: [{ id: 2, name: "Other.movie", download_finished: true, files: [{ id: 1, name: "Other.mp4", mimetype: "video/mp4" }] }] }));
    assert.equal(await client.getDownload(99), null);
    await assert.rejects(client.getStreamSource(99, 1), error => error.status === 404);
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("TorBox discovery covers the full account window and normalizes serialized IDs",async()=>{const previous=process.env.TORBOX_API_KEY;process.env.TORBOX_API_KEY="fixture-key";const urls=[];const fetcher=async(input)=>{urls.push(String(input));return Response.json({success:true,data:[{id:"84410301",name:"Elio.2025.1080p.WEB-DL",download_state:"cached",download_finished:true,files:[{id:"0",short_name:"Elio.2025.mp4",mimetype:"video/mp4"}]}]})};try{const downloads=await new TorBoxClient(fetcher).listDownloads();assert.match(urls[0],/limit=1000&offset=0/);assert.equal(downloads[0].id,84410301);assert.equal(downloads[0].files[0].id,0);assert.equal(downloads[0].ready,true)}finally{if(previous===undefined)delete process.env.TORBOX_API_KEY;else process.env.TORBOX_API_KEY=previous}});
