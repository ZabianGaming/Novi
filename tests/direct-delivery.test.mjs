import assert from "node:assert/strict";
import test from "node:test";
import { DirectCopyRecovery, DirectDeliveryRecovery, PreparedDirectLink, SlowStartPatience, isDirectFormatError, refreshDirectDelivery, warmDirectLink } from "../app/watch/direct-delivery.ts";

test("only reported decode/unsupported format errors initiate source replacement", () => {
  for (const code of [undefined, 0, 1, 2]) assert.equal(isDirectFormatError(code), false);
  for (const code of [3, 4]) assert.equal(isDirectFormatError(code), true);
});

test("format recovery excludes every failed file, rejects repeats and stops after three source changes", () => {
  const recovery = new DirectCopyRecovery();
  assert.equal(recovery.reject("source_torbox_1_0"), true);
  assert.equal(recovery.reject("source_torbox_1_0"), false);
  assert.equal(recovery.reject("source_torbox_2_0"), true);
  assert.equal(recovery.reject("source_torbox_3_1"), true);
  assert.equal(recovery.reject("source_torbox_4_1"), false);
  assert.equal(recovery.reject("source_local_private"), false);
  assert.deepEqual(recovery.exclusions(), ["/watch/1/0", "/watch/2/0", "/watch/3/1"]);
});

test("direct failures allow one provider URL refresh before copy recovery", () => {
  const recovery = new DirectDeliveryRecovery();
  assert.equal(recovery.retry(), true);
  assert.equal(recovery.retry(), false);
  assert.equal(recovery.retry(), false);
});

test("direct renewal preserves the opaque CDN URL and never appends Novi credentials", async () => {
  const previous = globalThis.fetch;
  const signal = new AbortController().signal;
  const cdn = "https://cdn.example/media.mp4?signature=opaque%2Ftoken&expires=123";
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "/api/v1/playback/sessions/session_one/direct-url");
      assert.equal(init.method, "POST"); assert.equal(init.cache, "no-store"); assert.equal(init.signal, signal);
      assert.equal(init.body, undefined);
      return Response.json({ streamUrl:cdn, refreshAfterSeconds:120 });
    };
    assert.deepEqual(await refreshDirectDelivery("session_one", signal), { url:cdn, refreshAfterSeconds:120 });
  } finally { globalThis.fetch = previous; }
});

test("failed and unsafe renewals fail without falling into a server proxy", async () => {
  const previous = globalThis.fetch;
  try {
    for (const response of [new Response(null, { status:403 }), Response.json({ streamUrl:"http://cdn.example/file" }), Response.json({ streamUrl:"https://user:secret@cdn.example/file" })]) {
      let calls = 0;
      globalThis.fetch = async () => { calls++; return response; };
      await assert.rejects(refreshDirectDelivery("session_one", new AbortController().signal));
      assert.equal(calls, 1);
    }
  } finally { globalThis.fetch = previous; }
});


test("prepared links are session-scoped, consumed once, and retain their original deadline",()=>{
  const prepared=new PreparedDirectLink();const link={url:"https://cdn.example/opaque?signature=secret",refreshAfterSeconds:600};
  prepared.remember("one",link,0);
  assert.deepEqual(prepared.take("one",120000),{...link,refreshAfterSeconds:480});
  assert.equal(prepared.take("one",120001),null);
  prepared.remember("one",link,0);assert.equal(prepared.take("two",1),null);
  prepared.remember("one",link,0);assert.equal(prepared.take("one",600000),null);
  prepared.remember("one",link,0);prepared.clear();assert.equal(prepared.take("one",1),null);
});


test("only sustained playback resets the reconnect budget for a later expiry",()=>{
  const recovery=new DirectDeliveryRecovery();assert.equal(recovery.retry(),true);
  recovery.observe(10,true,false);recovery.observe(200,true,true);recovery.observe(201,true,false);
  assert.equal(recovery.retry(),false,"a seek is not proof of recovery");
  recovery.observe(202,true,false);recovery.observe(202,true,false);assert.equal(recovery.retry(),false);
  recovery.observe(203,true,false);assert.equal(recovery.retry(),true,"a later failure can reconnect after actual progress");
  assert.equal(recovery.retry(),false,"repeated immediate failures remain bounded");
});

test("a slow first byte keeps waiting for the same session, but never past a media error or the limit", () => {
  const patience = new SlowStartPatience(180_000);
  const loading = { error: null, networkState: 2 };
  assert.equal(patience.allows("one", loading, 0), false, "an unattached session gets no patience");
  patience.attach("one", 1_000);
  patience.attach("one", 50_000); // A link refresh re-attaches the same session and keeps its clock.
  assert.equal(patience.allows("one", loading, 180_999), true);
  assert.equal(patience.allows("one", loading, 181_000), false);
  assert.equal(patience.allows("one", { error: { code: 4 }, networkState: 1 }, 2_000), false, "a format error is not a slow start");
  assert.equal(patience.allows("one", { error: null, networkState: 3 }, 2_000), false, "no source is not a slow start");
  assert.equal(patience.allows("two", loading, 2_000), false);
  patience.attach("two", 2_000);
  assert.equal(patience.allows("two", loading, 100_000), true, "a new session starts its own clock");
});

test("warming a direct link stops at the response headers and never reads the body", async () => {
  const seen = [];
  const send = async (url, init) => { seen.push({ url, init }); return new Response("body"); };
  let clock = 0;
  const result = await warmDirectLink("https://cdn.example/file.mp4?token=opaque", new AbortController().signal, { send, now: () => (clock += 400) });
  assert.deepEqual(result, { outcome: "ready", elapsedMs: 400 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://cdn.example/file.mp4?token=opaque");
  assert.equal(seen[0].init.mode, "no-cors"); assert.equal(seen[0].init.credentials, "omit");
  assert.equal(seen[0].init.signal.aborted, true, "the request is cancelled once headers arrive");
});

test("warming a direct link reports failures, timeouts and caller aborts without throwing", async () => {
  assert.equal((await warmDirectLink("https://cdn.example/a", new AbortController().signal, { send: async () => { throw new TypeError("network"); } })).outcome, "failed");
  let request;
  const hang = (_url, init) => { request = init; return new Promise(() => undefined); };
  assert.equal((await warmDirectLink("https://cdn.example/a", new AbortController().signal, { send: hang, timeoutMs: 5 })).outcome, "timeout");
  assert.equal(request.signal.aborted, true, "a timed-out request is cancelled");
  const caller = new AbortController();
  const pending = warmDirectLink("https://cdn.example/a", caller.signal, { send: (_url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))) });
  caller.abort();
  assert.equal((await pending).outcome, "failed");
});

test("once a session has shown media, a later stall is not treated as a slow first byte", () => {
  const patience = new SlowStartPatience(180_000);
  patience.attach("one", 0);
  assert.equal(patience.neverStarted("one"), true);
  patience.markStarted("one");
  assert.equal(patience.neverStarted("one"), false);
  assert.equal(patience.allows("one", { error: null, networkState: 2 }, 1_000), false);
  patience.attach(null, 0); patience.markStarted(null);
  assert.equal(patience.neverStarted(null), false);
});

test("a known slow Firefox start may wait longer than the default patience", () => {
  const patience = new SlowStartPatience(180_000);
  patience.attach("one", 0);
  const loading = { error: null, networkState: 2 };
  assert.equal(patience.allows("one", loading, 300_000), false);
  assert.equal(patience.allows("one", loading, 300_000, 600_000), true);
  assert.equal(patience.allows("one", loading, 600_000, 600_000), false);
});
