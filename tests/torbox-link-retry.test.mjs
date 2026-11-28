import assert from "node:assert/strict";
import test from "node:test";
import { TorBoxClient } from "../modules/torbox/client.ts";
import { fetchWithTorBoxRetry } from "../app/torbox-retry.ts";

const type = "https://novi.local/problems/torbox_stream_temporarily_unavailable";
const temporary = (seconds = 56) => Response.json({ type, retryAfterSeconds:seconds }, { status:503, headers:{ "retry-after":String(seconds) } });

test("TorBox database errors and rate limits retain safe retry instructions", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "private-account-key";
  try {
    for (const status of [500, 429, 200]) {
      const client = new TorBoxClient(async input => String(input).includes("/mylist?")
        ? Response.json({ success:true, data:[{ id:1, name:"Movie", download_finished:true, files:[{ id:2, name:"Movie.mp4", mimetype:"video/mp4" }] }] })
        : Response.json({ success:false, error:"DATABASE_ERROR", detail:"private-account-key https://cdn.example/signed-link" }, { status, headers:{ "retry-after":"56" } }));
      await assert.rejects(client.getStreamSource(1,2), error => {
        assert.equal(error.status,503); assert.equal(error.code,"torbox_stream_temporarily_unavailable"); assert.equal(error.retryAfter,56);
        assert.equal(error.message.includes("private-account-key"),false); assert.equal(error.message.includes("https://"),false); return true;
      });
    }
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("transient link errors wait for the provider deadline before retrying the same request", async () => {
  let calls = 0; const waits = [], notices = [];
  const body = JSON.stringify({ sourceId:"source_torbox_1_2" });
  const response = await fetchWithTorBoxRetry("/playback-info", { method:"POST", body }, message => notices.push(message), {
    fetcher:async (path, init) => { assert.equal(path,"/playback-info"); assert.equal(init.body,body); return ++calls === 1 ? temporary() : Response.json({ streamUrl:"https://cdn.example/file" }); },
    wait:async ms => { waits.push(ms); },
  });
  assert.equal(response.status,200); assert.equal(calls,2); assert.deepEqual(waits,[56000]); assert.match(notices[0],/56 seconds/);
});

test("retries stop after two attempts and never apply to unrelated errors or long cooldowns", async () => {
  let calls = 0, waits = 0;
  const response = await fetchWithTorBoxRetry("/watch", {}, () => {}, { fetcher:async () => { calls++; return temporary(); }, wait:async () => { waits++; } });
  assert.equal(response.status,503); assert.equal(calls,3); assert.equal(waits,2);
  for (const failure of [Response.json({ type:"unrelated" },{ status:503 }), new Response(null,{ status:401 }), temporary(3600)]) {
    calls=0;
    assert.equal(await fetchWithTorBoxRetry("/watch", {}, () => {}, { fetcher:async () => { calls++; return failure; }, wait:async () => assert.fail("must not wait") }),failure);
    assert.equal(calls,1);
  }
});

test("only playback delivery opts into a single retry for a TorBox transport failure", async () => {
  const unavailable = () => Response.json({ type: "https://novi.local/problems/torbox_unavailable" }, { status: 502 });
  for (const retryTransport of [false, true]) {
    let calls = 0;
    const waits = [];
    const response = await fetchWithTorBoxRetry("/playback-info", {}, () => {}, {
      retryTransport, fetcher: async () => { calls++; return unavailable(); }, wait: async ms => { waits.push(ms); },
    });
    assert.equal(response.status, 502);
    assert.equal(calls, retryTransport ? 2 : 1);
    assert.deepEqual(waits, retryTransport ? [500] : []);
  }
});

test("closing playback aborts the retry wait without another provider request", async () => {
  const controller = new AbortController(); let calls=0;
  await assert.rejects(fetchWithTorBoxRetry("/watch", { signal:controller.signal }, () => controller.abort(), {
    fetcher:async () => { calls++; return temporary(); },
  }), { name:"AbortError" });
  assert.equal(calls,1);
});
