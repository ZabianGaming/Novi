import assert from "node:assert/strict";
import test from "node:test";
import { SearchHistoryClient } from "../app/search-history-client.ts";

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const reply = (userId, queries) => Response.json({ userId, queries });
const tick = () => new Promise(resolve => setImmediate(resolve));

test("clear all removes only its displayed snapshot and keeps other-device additions", async () => {
  let queries = ["Dune", "Alien"], deletes = [];
  const { client, state } = fixture(async (_url, init) => {
    if (init.method === "DELETE") {
      const body = JSON.parse(init.body);
      assert.equal(body.expectedUserId, "alice");
      deletes.push(body.query);
      queries = queries.filter(query => query !== body.query);
      if (deletes.length === 1) queries.unshift("New on another device");
    }
    return reply("alice", queries);
  });
  await client.load(); await client.forgetAll();
  assert.deepEqual(deletes, ["Dune", "Alien"]);
  assert.deepEqual(state().queries, ["New on another device"]);
  assert.equal(state().pending, 0);
});

test("clear all stops on failures and leaves remaining history available to retry", async () => {
  let deletes = 0;
  const { client, state } = fixture(async (_url, init) => {
    if (init.method === "DELETE") { deletes++; return new Response(null, { status: 503 }); }
    return reply("alice", ["Dune", "Alien"]);
  });
  await client.load(); await client.forgetAll();
  assert.equal(deletes, 1);
  assert.deepEqual(state().queries, ["Dune", "Alien"]);
  assert.match(state().message, /remove/);
});

test("clear all stops when the account changes between removals", async () => {
  let deletes = 0;
  const { client, state } = fixture(async (_url, init) => {
    if (init.method === "DELETE") { deletes++; return new Response(null, { status: 409 }); }
    return reply("alice", ["Dune", "Alien"]);
  });
  await client.load(); await client.forgetAll();
  assert.equal(deletes, 1);
  assert.deepEqual(state().queries, []);
  assert.match(state().message, /account changed/);
});
function fixture(request) { const states = []; const client = new SearchHistoryClient(state => states.push(state), request); return { client, states, state: () => states.at(-1) }; }

test("default browser fetch preserves its receiver for recent-search reads and writes", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async function (url, init) {
    assert.equal(this, globalThis, "native Window.fetch rejects a SearchHistoryClient receiver");
    calls.push({ url, method: init.method ?? "GET" });
    return reply("alice", init.method === "PUT" ? ["Pokemon"] : []);
  };
  try {
    const states = [];
    const client = new SearchHistoryClient(state => states.push(state));
    await client.load();
    await client.remember("Pokemon");
    assert.deepEqual(states.at(-1).queries, ["Pokemon"]);
    await client.forget("Pokemon");
    assert.equal(states.at(-1).message, null);
    assert.deepEqual(calls.map(call => call.method), ["GET", "PUT", "DELETE"]);
  } finally { globalThis.fetch = original; }
});

test("recent-search writes pin server identity and serialize without replacing remote lists", async () => {
  const calls = []; const save = deferred();
  const f = fixture(async (_url, init) => {
    calls.push(init); if (!init.method) return reply("alice", ["Existing"]);
    if (calls.length === 2) return save.promise;
    return reply("alice", ["First", "Other device"]);
  });
  await f.client.load(); const first = f.client.remember(" First "); const second = f.client.forget("Existing");
  await tick(); assert.equal(calls.length, 2); assert.equal(f.state().pending, 2); assert.deepEqual(f.state().queries, ["Existing"]);
  assert.deepEqual(JSON.parse(calls[1].body), { query: "First", expectedUserId: "alice" }); assert.equal(calls[1].keepalive, true);
  save.resolve(reply("alice", ["First", "Other device", "Existing"])); await Promise.all([first, second]);
  assert.equal(calls[2].method, "DELETE"); assert.deepEqual(JSON.parse(calls[2].body), { query: "Existing", expectedUserId: "alice" });
  assert.deepEqual(f.state().queries, ["First", "Other device"]); assert.equal(f.state().pending, 0);
});

test("load and save responses from an old account cannot repaint a refreshed account", async () => {
  const oldRead = deferred(), oldWrite = deferred(); let gets = 0;
  const f = fixture(async (_url, init) => { if (init.method) return oldWrite.promise; gets++; return gets === 1 ? oldRead.promise : reply(gets === 2 ? "alice" : "bob", [gets === 2 ? "Alice" : "Bob"]); });
  const firstLoad = f.client.load(); await f.client.load(); oldRead.resolve(reply("wrong-old-account", ["Private"])); await firstLoad;
  assert.deepEqual(f.state().queries, ["Alice"]);
  const save = f.client.remember("Old search"); await tick(); await f.client.load();
  oldWrite.resolve(reply("alice", ["Old search", "Alice"])); await save;
  assert.deepEqual(f.state().queries, ["Bob"]);
});

test("an account-change rejection clears private history and cancels queued old-account writes", async () => {
  let writes = 0;
  const f = fixture(async (_url, init) => { if (!init.method) return reply("alice", ["Private"]); writes++; return new Response(null, { status: 409 }); });
  await f.client.load(); await Promise.all([f.client.remember("First"), f.client.remember("Second")]);
  assert.equal(writes, 1); assert.deepEqual(f.state().queries, []); assert.equal(f.state().pending, 0); assert.match(f.state().message, /account changed/);
});

test("history failures preserve search operation and never report an unconfirmed save or removal", async () => {
  let failure = false;
  const f = fixture(async (_url, init) => !init.method && !failure ? reply("alice", ["Keep me"]) : Response.json({ detail: "SDK private secret" }, { status: 503 }));
  await f.client.load(); await f.client.forget("Keep me"); assert.deepEqual(f.state().queries, ["Keep me"]); assert.match(f.state().message, /Couldn’t remove/); assert.doesNotMatch(f.state().message, /SDK|secret/);
  failure = true; await f.client.load(); await f.client.remember("No local fallback");
  assert.deepEqual(f.state().queries, []); assert.equal(f.state().pending, 0); assert.match(f.state().message, /unavailable/);
});

test("an action while the initial load is pending uses its verified owner, and disposal ignores callbacks", async () => {
  const read = deferred(); const calls = [];
  const f = fixture(async (_url, init) => { calls.push(init); return init.method ? reply("alice", ["New"]) : read.promise; });
  const loading = f.client.load(); const save = f.client.remember("New"); read.resolve(reply("alice", [])); await Promise.all([loading, save]);
  assert.equal(JSON.parse(calls[1].body).expectedUserId, "alice"); assert.deepEqual(f.state().queries, ["New"]);
  const read2 = deferred(); const g = fixture(() => read2.promise); const loading2 = g.client.load(); g.client.dispose(); const count = g.states.length;
  read2.resolve(reply("alice", ["Hidden"])); await loading2; assert.equal(g.states.length, count);
});
