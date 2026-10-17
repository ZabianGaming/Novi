import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient } from "../modules/torbox/client.ts";

test("direct URLs accept signed HTTPS media but reject account credentials and unsafe destinations", async () => {
  const previous = process.env.TORBOX_API_KEY;
  const key = "fixture-account-secret";
  process.env.TORBOX_API_KEY = key;
  try {
    const clientFor = (link, failure = false) => new TorBoxClient(async (input) => {
      if (String(input).includes("/mylist?")) return Response.json({ success: true, data: [{ id: 1, name: "Example", download_finished: true, files: [{ id: 0, name: "Example.mp4", mimetype: "video/mp4" }] }] });
      assert.equal(new URL(input).searchParams.get("redirect"), "false");
      return Response.json(failure ? { success: false, detail: link } : { success: true, data: link });
    });
    const safe = "https://cdn.example.net/file/movie.mp4?signature=temporary-file-secret";
    assert.equal((await clientFor(safe).getStreamSource(1, 0)).url.href, safe);
    for (const unsafe of [
      `https://api.torbox.app/v1/api/torrents/requestdl?token=${key}`,
      `https://cdn.example.net/file?token=${key}`,
      `https://cdn.example.net/${key}`,
      `https://cdn.example.net/file?value=%2566ixture-account-secret`,
      "http://cdn.example.net/file", "https://localhost/file", "https://127.0.0.1/file", "https://user:password@cdn.example.net/file",
    ]) {
      await assert.rejects(clientFor(unsafe).getStreamSource(1, 0), (error) => {
        assert.equal(error.code, "torbox_stream_policy_blocked");
        assert.ok(!error.message.includes(key));
        return true;
      });
    }
    await assert.rejects(clientFor(`Request failed for token=${key}`, true).getStreamSource(1, 0), (error) => !error.message.includes(key));
  } finally {
    if (previous === undefined) delete process.env.TORBOX_API_KEY;
    else process.env.TORBOX_API_KEY = previous;
  }
});
