import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const stamp = "2026-10-01T00:00:00.000Z";
const item = (id, extra = {}) => ({ id, kind: "movie", preferred_title: id, sort_title: id, state: "active", created_at: stamp, updated_at: stamp, ...extra });
const external = (itemId, id = itemId) => ({ item_id: itemId, provider: "tvdb", external_id: id });
const metadata = (provider, extra = {}) => ({ field: "title", language: "en", value_json: "Example", provider, confidence: 1, fetched_at: "2026-10-17T00:00:00.000Z", selected: true, ...extra });
const event = (id, itemId = "movie") => ({ id, type: "library-item-updated.v1", occurredAt: "2026-10-17T00:00:00.000Z", aggregateType: "library-item", aggregateId: itemId, actorUserId: null, correlationId: "correlation", payload: { itemId, fields: ["title:en"] } });

test("Supabase catalog enforces authoritative atomic records and durable metadata events", async (t) => {
  const db = freshPGlite();
  const migration = await readFile(new URL("../supabase/migrations/202610170002_catalog.sql", import.meta.url), "utf8");
  const role = async (name) => { await db.exec("reset role"); await db.exec(`set role ${name}`); };
  const upsert = (items, ids = [], server = "home") => db.query("select public.novi_upsert_catalog($1,$2::jsonb,$3::jsonb)", [server, JSON.stringify(items), JSON.stringify(ids)]);
  const refresh = async (values, e = event("event-1"), server = "home", id = "movie") => (await db.query("select public.novi_replace_catalog_metadata($1,$2,$3::jsonb,$4::jsonb) as revision", [server, id, JSON.stringify(values), JSON.stringify(e)])).rows[0].revision;
  const get = async (id, server = "home") => (await db.query("select * from public.novi_catalog_items where server_id=$1 and id=$2", [server, id])).rows[0];
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec(migration);
    await db.exec(migration);
    await role("service_role");

    await t.test("parent hierarchy, uniqueness and lookup identities are server scoped", async () => {
      await upsert([item("episode", { kind: "episode", parent_id: "season" }), item("season", { kind: "season", parent_id: "series" }), item("series", { kind: "series" }), item("movie", { year: 2020, runtime_seconds: 100, metadata_revision: 4 })], [external("movie", "123")]);
      await upsert([item("movie", { year: 1999 })], [external("movie", "123")], "away");
      assert.equal((await get("movie")).year, 2020);
      assert.equal((await get("movie", "away")).year, 1999);
      await assert.rejects(upsert([item("orphan", { parent_id: "absent" })]), /foreign key/);
      assert.equal(await get("orphan"), undefined);
      await assert.rejects(upsert([item("another")], [external("another", "123")]), /unique constraint/);
      assert.equal(await get("another"), undefined);
      await upsert([item("only-away")], [], "away");
      await assert.rejects(upsert([item("cross-server", { parent_id: "only-away" })]), /foreign key/);
    });

    await t.test("partial records preserve omitted fields and creation time; explicit null clears", async () => {
      await upsert([item("movie", { created_at: "2026-10-15T00:00:00.000Z", preferred_title: "Renamed", metadata_revision: 1 })]);
      const saved = await get("movie");
      assert.equal(saved.year, 2020);
      assert.equal(saved.runtime_seconds, 100);
      assert.equal(saved.metadata_revision, 4);
      assert.equal(new Date(saved.created_at).toISOString(), stamp);
      await upsert([item("movie", { preferred_title: "Transient title", sort_title: "transient", preserve_title: true })]);
      assert.equal((await get("movie")).preferred_title, "Renamed");
      assert.equal((await get("movie")).sort_title, "movie");
      await assert.rejects(upsert([item("movie", { preserve_title: "true" })]), /Invalid title preservation/);
      await upsert([item("movie", { year: null })]);
      assert.equal((await get("movie")).year, null);
      assert.equal((await get("movie")).preferred_title, "movie");
      await assert.rejects(upsert([item("bad-kind", { kind: "malicious" })]), /check constraint/);
      await assert.rejects(upsert([item("negative-duration", { runtime_seconds: -1 })]), /check constraint/);
      await assert.rejects(upsert([item("invalid id")]), /check constraint/);
      await assert.rejects(upsert([item("x".repeat(129))]), /check constraint/);
      await assert.rejects(upsert(Array.from({ length: 501 }, () => item("too-many"))), /too large/);
    });

    await t.test("metadata selection, revision and event are atomic and idempotent", async () => {
      assert.equal(await refresh([metadata("first"), metadata("other", { selected: false })]), 5);
      assert.equal(await refresh([metadata("first"), metadata("other", { selected: false })]), 5);
      assert.equal(await refresh([metadata("second")], event("event-2")), 6);
      const selected = (await db.query("select provider from public.novi_catalog_metadata where server_id='home' and item_id='movie' and selected")).rows;
      assert.deepEqual(selected, [{ provider: "second" }]);
      assert.equal((await db.query("select count(*)::integer as count from public.novi_catalog_events")).rows[0].count, 2);
      await assert.rejects(refresh([metadata("third")], { ...event("event-2"), correlationId: "changed" }), /another event/);
      await assert.rejects(refresh([metadata("bad-a"), metadata("bad-b")], event("invalid-selection")), /unique constraint/);
      await assert.rejects(refresh([metadata("third")], event("invalid-item", "other-item")), /Invalid catalog event/);
      await assert.rejects(refresh([metadata("third")], event("invalid event id")), /Invalid catalog event/);
      await assert.rejects(refresh([metadata("third")], { ...event("invalid-correlation"), correlationId: "invalid correlation" }), /Invalid catalog event/);
      await assert.rejects(refresh([metadata("third", { confidence: 2 })], event("invalid-confidence")), /check constraint/);
      assert.equal((await get("movie")).metadata_revision, 6);
      assert.deepEqual((await db.query("select provider from public.novi_catalog_metadata where server_id='home' and selected")).rows, [{ provider: "second" }]);
      assert.equal((await db.query("select count(*)::integer as count from public.novi_catalog_events")).rows[0].count, 2);
      assert.equal(await refresh([], null), 6);
      assert.equal((await get("movie", "away")).metadata_revision, 1);
    });

    await t.test("stale lookup filters providers, state, freshness and server with stable ordering", async () => {
      await upsert([item("stale-b"), item("stale-a"), item("inactive", { state: "deleted" }), item("unsupported")], [external("stale-b"), external("stale-a"), external("inactive"), { ...external("unsupported"), provider: "other" }]);
      const stale = async (limit = 50) => (await db.query("select * from public.novi_stale_catalog_items('home','2026-10-10',$1)", [limit])).rows;
      assert.deepEqual(await stale(), [{ id: "stale-a" }, { id: "stale-b" }]);
      assert.deepEqual(await stale(1), [{ id: "stale-a" }]);
      await assert.rejects(stale(501), /Invalid stale/);
    });

    await t.test("browser roles cannot access catalog, metadata events, or RPCs", async () => {
      for (const name of ["anon", "authenticated"]) {
        await role(name);
        for (const table of ["novi_catalog_items", "novi_catalog_external_ids", "novi_catalog_metadata", "novi_catalog_events"]) {
          await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
          await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
        }
        await assert.rejects(upsert([]), /permission denied/);
        await assert.rejects(refresh([]), /permission denied/);
        await assert.rejects(db.query("select * from public.novi_stale_catalog_items('home',now(),1)"), /permission denied/);
      }
    });
  } finally { await db.close(); }
});
