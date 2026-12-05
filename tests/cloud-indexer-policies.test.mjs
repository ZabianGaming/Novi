import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { resolveIndexerConfigurations, resolveNativeIndexers, listSanitizedConfigurations, saveIndexerConfiguration, deleteIndexerConfiguration, setIndexerEnabled } from "../modules/indexers/store.ts";
import { nativeIndexerDefaults } from "../modules/indexers/native.ts";

test("cloud indexers retain encryption, server isolation and authoritative enable/delete state", async (t) => {
  const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_CONFIG_ENCRYPTION_KEY", "NOVI_INDEXERS_JSON"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch; const originalBindings = globalThis.__NOVI_RUNTIME_BINDINGS__;
  const db = freshPGlite(); let unavailable = false; let calls = 0; let localReads = 0;
  const input = { id: "fixture", definitionId: "generic-torznab", name: "Fixture", protocol: "torznab", baseUrl: "https://indexer.example.test/api?format=xml", apiKey: "private-api-key", enabled: true, priority: 12, categories: [2000, 5000], allowPrivateAddress: false };
  const failClosed = (error) => error.status === 503 && error.code === "policy_storage_unavailable" && !error.message.includes("private-provider-error");
  Object.assign(process.env, { SUPABASE_URL: "https://indexer-policy.example.test", SUPABASE_SECRET_KEY: "service-test-key", NOVI_SERVER_ID: "home", NOVI_CONFIG_ENCRYPTION_KEY: "stable-encryption-test-secret", NOVI_INDEXERS_JSON: JSON.stringify([{ ...input, id: "deployment-fallback" }]) });
  globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: { prepare() { localReads++; throw new Error("Unexpected local read"); } } };
  const tableNames = ["novi_indexer_configurations", "novi_native_indexer_settings"];
  const columns = ["server_id", "id", "definition_id", "name", "protocol", "base_url", "encrypted_api_key", "enabled", "priority", "categories", "allow_private_address", "updated_at"];
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const migration = await readFile(new URL("../supabase/migrations/202610170007_indexer_policies.sql", import.meta.url), "utf8");
    await db.exec(migration); await db.exec(migration); await db.exec("set role service_role");
    globalThis.fetch = async (input, init) => {
      calls++;
      const request = new Request(input, init); const url = new URL(request.url);
      assert.equal(url.origin, "https://indexer-policy.example.test");
      assert.equal(request.headers.get("apikey"), "service-test-key");
      if (unavailable) return Response.json({ message: "private-provider-error" }, { status: 500 });
      try {
        const table = url.pathname.split("/").at(-1);
        if (url.pathname.includes("/rpc/")) {
          assert.equal(table, "novi_set_indexer_enabled");
          const body = await request.json();
          return Response.json((await db.query("select novi_set_indexer_enabled($1,$2,$3) as value", [body.p_server_id, body.p_id, body.p_enabled])).rows[0].value);
        }
        assert.ok(tableNames.includes(table));
        if (request.method === "POST") {
          const body = await request.json(); assert.ok(["home", "away"].includes(body.server_id));
          const keys = Object.keys(body); assert.ok(keys.every((key) => columns.includes(key)));
          assert.equal(url.searchParams.get("on_conflict"), "server_id,id");
          const args = keys.map((key) => key === "categories" ? JSON.stringify(body[key]) : body[key]);
          await db.query(`insert into ${table} (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) on conflict(server_id,id) do update set ${keys.filter((key) => !["server_id", "id"].includes(key)).map((key) => `${key}=excluded.${key}`).join(",")}`, args);
          return new Response(null, { status: 201 });
        }
        assert.ok(["eq.home", "eq.away"].includes(url.searchParams.get("server_id")), "every read/delete must specify server scope");
        const args = []; const conditions = [];
        for (const key of ["server_id", "id"]) {
          const value = url.searchParams.get(key);
          if (value) { assert.ok(value.startsWith("eq.")); args.push(value.slice(3)); conditions.push(`${key}=$${args.length}`); }
        }
        if (request.method === "DELETE") { await db.query(`delete from ${table} where ${conditions.join(" and ")}`, args); return new Response(null, { status: 204 }); }
        return Response.json((await db.query(`select * from ${table} where ${conditions.join(" and ")} order by priority`, args)).rows);
      } catch (error) { return Response.json({ message: error.message }, { status: 400 }); }
    };
    await t.test("encrypted credentials round trip without SQLite and sanitized listing omits secrets and raw URLs", async () => {
      assert.deepEqual(await resolveIndexerConfigurations(), [], "deployment JSON is never merged into authoritative cloud records");
      await saveIndexerConfiguration(input);
      const stored = (await db.query("select * from novi_indexer_configurations")).rows[0];
      assert.notEqual(stored.encrypted_api_key, input.apiKey); assert.ok(!stored.encrypted_api_key.includes(input.apiKey)); assert.match(stored.encrypted_api_key, /^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
      const encrypted = stored.encrypted_api_key;
      assert.equal((await resolveIndexerConfigurations())[0].apiKey, input.apiKey);
      await saveIndexerConfiguration({ ...input, enabled: false, priority: 8 });
      assert.notEqual((await db.query("select encrypted_api_key from novi_indexer_configurations")).rows[0].encrypted_api_key, encrypted, "new writes use random GCM nonces");
      const listed = (await listSanitizedConfigurations()).find((row) => row.id === input.id);
      assert.equal(listed.credentialsConfigured, true); assert.equal(listed.endpoint, "https://indexer.example.test/api"); assert.equal(listed.enabled, false);
      for (const key of ["apiKey", "encrypted_api_key", "baseUrl"]) assert.equal(key in listed, false);
      assert.ok(!JSON.stringify(listed).includes(input.apiKey));
    });
    await t.test("atomic native and connected toggles preserve priorities and unknown IDs return 404", async () => {
      await setIndexerEnabled("fixture", true); assert.equal((await resolveIndexerConfigurations())[0].priority, 8);
      await db.query("insert into novi_native_indexer_settings(server_id,id,enabled,priority) values('home','torrentio',true,7)");
      await setIndexerEnabled("torrentio", false);
      const native = (await resolveNativeIndexers()).find((row) => row.id === "torrentio"); assert.equal(native.priority, 7); assert.equal(native.enabled, false);
      await setIndexerEnabled("audiobookbay", false); assert.equal((await resolveNativeIndexers()).find((row) => row.id === "audiobookbay").priority, 10);
      await assert.rejects(setIndexerEnabled("unknown", true), (error) => error.status === 404 && error.code === "indexer_not_found");
      process.env.NOVI_SERVER_ID = "away"; assert.deepEqual(await resolveIndexerConfigurations(), []);
      assert.equal((await resolveNativeIndexers()).find((row) => row.id === "torrentio").enabled, true);
      await saveIndexerConfiguration({ ...input, apiKey: "away-secret" });
      process.env.NOVI_SERVER_ID = "home"; await deleteIndexerConfiguration("fixture");
      assert.deepEqual(await resolveIndexerConfigurations(), [], "deleted providers stay deleted despite deployment JSON");
      process.env.NOVI_SERVER_ID = "away"; assert.equal((await resolveIndexerConfigurations())[0].apiKey, "away-secret"); process.env.NOVI_SERVER_ID = "home";
    });
    await t.test("URL credentials and private hosts require safe explicit configuration", async () => {
      const before = calls;
      for (const baseUrl of ["https://user:secret@indexer.example/api", "https://indexer.example/api?apikey=secret", "https://indexer.example/api?access_token=secret", "https://127.0.0.1/api", "http://public.example/api"]) {
        await assert.rejects(saveIndexerConfiguration({ ...input, baseUrl }), (error) => error.code === "invalid_indexer_url");
      }
      assert.equal(calls, before);
      // Hosted Novi never saves a private connector, even when the caller allows it.
      await assert.rejects(saveIndexerConfiguration({ ...input, baseUrl: "http://127.0.0.1/api", allowPrivateAddress: true }), (error) => error.code === "invalid_indexer_url");
      await saveIndexerConfiguration(input);
      await db.exec("update novi_indexer_configurations set base_url='https://user:secret@indexer.example/api' where server_id='home'");
      await assert.rejects(resolveIndexerConfigurations(), failClosed);
      await saveIndexerConfiguration(input);
    });
    await t.test("outages, invalid bootstrap and decryption failures cannot resurrect local or deployment defaults", async () => {
      unavailable = true;
      for (const action of [resolveIndexerConfigurations, resolveNativeIndexers, listSanitizedConfigurations, () => saveIndexerConfiguration(input), () => deleteIndexerConfiguration("fixture"), () => setIndexerEnabled("torrentio", true)]) await assert.rejects(action(), failClosed);
      unavailable = false; process.env.NOVI_CONFIG_ENCRYPTION_KEY = "incorrect-key";
      await assert.rejects(resolveIndexerConfigurations(), failClosed);
      process.env.NOVI_CONFIG_ENCRYPTION_KEY = "stable-encryption-test-secret";
      // Without a server store (tests only; hosted refuses to start) the defaults apply and changes fail.
      delete process.env.NOVI_SERVER_ID;
      assert.deepEqual((await resolveNativeIndexers()).map(provider => provider.id), nativeIndexerDefaults.map(provider => provider.id));
      await assert.rejects(saveIndexerConfiguration(input), error => error.status === 503 && error.code === "settings_storage_unavailable");
      process.env.NOVI_SERVER_ID = "home";
      assert.equal(localReads, 0);
    });
    await t.test("RLS and grants prohibit browser reads, writes and toggle RPCs", async () => {
      for (const role of ["anon", "authenticated"]) {
        await db.exec(`reset role; set role ${role}`);
        for (const table of tableNames) {
          await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
          await assert.rejects(db.query(`delete from ${table}`), /permission denied/);
          await assert.rejects(db.query(`update ${table} set enabled=true`), /permission denied/);
        }
        await assert.rejects(db.query("select novi_set_indexer_enabled('home','torrentio',true)"), /permission denied/);
      }
      await db.exec("reset role; set role service_role");
      assert.equal((await db.query("select count(*)::int as n from novi_indexer_configurations")).rows[0].n, 2);
      await assert.rejects(db.query("select novi_set_indexer_enabled('invalid id','torrentio',true)"), /Invalid server ID/);
    });
  } finally {
    globalThis.fetch = originalFetch; globalThis.__NOVI_RUNTIME_BINDINGS__ = originalBindings;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});
