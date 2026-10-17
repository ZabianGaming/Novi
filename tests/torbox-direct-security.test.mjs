import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient, assertBrowserSafeTorBoxUrl } from "../modules/torbox/client.ts";

test("server sources retain credential-bearing CDN links while browser issuance requires explicit consent", async () => {
  const previous = process.env.TORBOX_API_KEY;
  const previousExposure = process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
  delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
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
      "http://cdn.example.net/file", "https://localhost/file", "https://127.0.0.1/file", "https://user:password@cdn.example.net/file",
    ]) {
      await assert.rejects(clientFor(unsafe).getStreamSource(1, 0), (error) => {
        assert.equal(error.code, "torbox_stream_policy_blocked");
        assert.ok(!error.message.includes(key));
        return true;
      });
    }
    for (const link of [
      `https://nexus-296.snam.tb-cdn.io/dld/file?token=${key}`,
      `https://storage.torbox.app/file/${key}`,
      `https://nexus.erth.tb-cdn.earth/dld/file?token=${key}`,
      `https://storage.tb-cdn.cx/dld/file?value=%2566ixture-account-secret`,
    ]) {
      const source = await clientFor(link).getStreamSource(1, 0);
      assert.equal(source.url.href, link, "server proxy must retain the provider credential");
      delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
      assert.throws(() => assertBrowserSafeTorBoxUrl(source.url), error => error.code === "torbox_direct_credential_required" && !error.message.includes(key));
      process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = "true";
      assert.doesNotThrow(() => assertBrowserSafeTorBoxUrl(source.url));
    }
    assert.doesNotThrow(() => assertBrowserSafeTorBoxUrl(new URL(safe)));
    for (const host of ["attacker.example", "tb-cdn.io.attacker.example", "fake-torbox.app", "api.torbox.app"]) {
      assert.throws(() => assertBrowserSafeTorBoxUrl(new URL(`https://${host}/file?token=${key}`)), error => error.code === "torbox_direct_cdn_unrecognized");
    }
    await assert.rejects(clientFor(`Request failed for token=${key}`, true).getStreamSource(1, 0), (error) => !error.message.includes(key));
  } finally {
    if (previousExposure === undefined) delete process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE;
    else process.env.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE = previousExposure;
    if (previous === undefined) delete process.env.TORBOX_API_KEY;
    else process.env.TORBOX_API_KEY = previous;
  }
});
