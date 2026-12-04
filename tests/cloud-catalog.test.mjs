import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { D1LibraryItemRepository } from "../modules/media-items/repository.ts";
import { registerTorboxPlaybackSource, registerAudiobookPlaybackSource } from "../modules/media-sources/transient-registration.ts";
import { backfillCanonicalLibrary, upsertCanonicalAsset } from "../modules/media-items/backfill.ts";
import { MetadataManager } from "../modules/metadata/manager.ts";
import { bridgeCatalogEvents, cloudCatalogEnabled, staleCloudCatalogItems } from "../modules/media-items/cloud-catalog.ts";
import { readSourceCatalogSeed } from "../scripts/seed-source-catalog.mjs";

test("cloud catalog owns records while source storage stays local", async (t) => {
  const keys = ["NOVI_CATALOG_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_CATALOG_STORE: "supabase", SUPABASE_URL: "https://catalog.example.test", SUPABASE_SECRET_KEY: "catalog-server-test-key", NOVI_SERVER_ID: "catalog-family" });
  const root = await mkdtemp(join(tmpdir(), "novi-cloud-catalog-"));
  const local = createLocalD1(join(root, "local.sqlite3"));
  const pg = freshPGlite();
  await ensureNoviSchema(local);
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202610170002_catalog.sql", import.meta.url), "utf8"));
  let failCloud = false;
  let failAck = false;
  // A small PostgREST transport harness runs the actual RPCs against PostgreSQL.
  // It leaves database constraints and transactional behavior in the real engine.
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    assert.equal(url.origin, "https://catalog.example.test");
    assert.equal(request.headers.get("apikey"), "catalog-server-test-key");
    if (failCloud || (failAck && request.method === "PATCH")) return Response.json({ code: "TEST_UNAVAILABLE", message: "private-provider-error" }, { status: 400 });
    try {
      if (url.pathname.includes("/rpc/")) {
        const name = url.pathname.split("/").at(-1);
        assert.ok(["novi_upsert_catalog", "novi_replace_catalog_metadata", "novi_stale_catalog_items"].includes(name));
        const body = await request.json();
        assert.equal(body.p_server_id, "catalog-family");
        const values = Object.values(body).map((v) => typeof v === "object" ? JSON.stringify(v) : v);
        const args = values.map((_, i) => `$${i + 1}`).join(",");
        const sql = name === "novi_stale_catalog_items" ? `select * from public.${name}(${args})` : `select public.${name}(${args}) as result`;
        const result = await pg.query(sql, values);
        return Response.json(name === "novi_stale_catalog_items" ? result.rows : result.rows[0]?.result ?? null);
      }
      const table = url.pathname.split("/").at(-1);
      assert.ok(["novi_catalog_items", "novi_catalog_external_ids", "novi_catalog_metadata", "novi_catalog_events"].includes(table));
      const parameters = []; const conditions = [];
      for (const [key, value] of url.searchParams) {
        if (["select", "order", "limit", "offset"].includes(key)) continue;
        assert.match(key, /^[a-z_]+$/);
        if (value === "is.null") conditions.push(`${key} is null`);
        else { assert.ok(value.startsWith("eq.")); parameters.push(value.slice(3)); conditions.push(`${key}=$${parameters.length}`); }
      }
      let sql;
      if (request.method === "PATCH") {
        const value = await request.json(); parameters.push(value.delivered_at);
        sql = `update public.${table} set delivered_at=$${parameters.length} where ${conditions.join(" and ")}`;
      } else {
        const selection = url.searchParams.get("select") || "*";
        assert.match(selection, /^(\*|[a-z_,]+)$/);
        sql = `select ${selection} from public.${table} where ${conditions.join(" and ")}`;
        if (url.searchParams.has("order")) {
          const order = url.searchParams.get("order").split(",").map((part) => { const [column, direction, nulls] = part.split("."); assert.match(column, /^[a-z_]+$/); return `${column} ${direction === "desc" ? "desc" : "asc"}${nulls === "nullsfirst" ? " nulls first" : ""}`; });
          sql += ` order by ${order.join(",")}`;
        }
        if (url.searchParams.has("limit")) sql += ` limit ${Number(url.searchParams.get("limit"))}`;
        if (url.searchParams.has("offset")) sql += ` offset ${Number(url.searchParams.get("offset"))}`;
      }
      const result = await pg.query(sql, parameters);
      return Response.json(result.rows);
    } catch (error) { return Response.json({ code: error.code || "TEST_ERROR", message: error.message }, { status: 400 }); }
  };
  try {
    const repo = new D1LibraryItemRepository();
    let movie;
    await t.test("registration, lookup and authoritative edits leave only local identity placeholders", async () => {
      const id = await registerTorboxPlaybackSource(local, { tvdbId: 42, mediaType: "movie", title: "Cloud title", torrentId: 11, fileId: 1, fileName: "Movie.mp4" });
      movie = await repo.get(id);
      assert.equal(movie.preferredTitle, "Cloud title");
      assert.equal((await repo.findByExternalId("tvdb", "42")).id, id);
      assert.equal((await local.prepare("select preferred_title from library_items where id=?").bind(id).first()).preferred_title, "Cloud catalog item");
      assert.equal((await local.prepare("select count(*) as n from external_ids").first()).n, 0);
      await repo.upsert({ ...movie, preferredTitle: "Authoritative title" });
      assert.equal((await repo.get(id)).preferredTitle, "Authoritative title");
      await registerTorboxPlaybackSource(local, { tvdbId: 42, mediaType: "movie", title: "Old release title", torrentId: 11, fileId: 1 });
      assert.equal((await repo.get(id)).preferredTitle, "Authoritative title");
      assert.equal((await local.prepare("select provider from media_sources").first()).provider, "torbox");
    });
    await t.test("series hierarchy and audiobook chapters retain their source links and ordering", async () => {
      for (const episodeNumber of [9, 2]) await registerTorboxPlaybackSource(local, { tvdbId: 77, mediaType: "series", title: "Series", seasonNumber: 1, episodeNumber, torrentId: 77, fileId: episodeNumber });
      assert.deepEqual((await repo.listChildren("item_series_tvdb_77_season_1")).map((item) => item.indexNumber), [2, 9]);
      const chapter = await registerAudiobookPlaybackSource(local, { bookId: "OL42W", title: "Book", assetId: "audio42", fileName: "Chapter.m4b", chapterIndex: 0, chapterTitle: "Start", durationSeconds: 100 });
      assert.equal((await repo.get(chapter)).runtimeSeconds, 100);
      assert.equal((await repo.findByExternalId("open-library", "OL42W")).kind, "audiobook");
    });
    await t.test("metadata replacement keeps a durable event through failed local acknowledgement", async () => {
      const manager = new MetadataManager(local).register({ providerId: "tvdb", order: 1, supports: () => true, refresh: async () => ({ values: { overview: "Cloud metadata" }, providerRevision: "v1", fetchedAt: new Date().toISOString() }) });
      failAck = true;
      const result = await manager.refresh(movie, { language: "en", externalIds: { tvdb: "42" } });
      assert.equal(result.updated, true);
      assert.equal((await pg.query("select value_json from novi_catalog_metadata where item_id=$1", [movie.id])).rows[0].value_json, "Cloud metadata");
      assert.equal((await local.prepare("select count(*) as n from metadata_values").first()).n, 0);
      assert.equal((await local.prepare("select count(*) as n from event_outbox").first()).n, 1);
      assert.equal((await pg.query("select delivered_at from novi_catalog_events")).rows[0].delivered_at, null);
      failAck = false; await bridgeCatalogEvents(local); await bridgeCatalogEvents(local);
      assert.equal((await local.prepare("select count(*) as n from event_outbox").first()).n, 1);
      assert.ok((await pg.query("select delivered_at from novi_catalog_events")).rows[0].delivered_at);
      assert.equal((await repo.get(movie.id)).metadataRevision, 2);
      assert.ok(!(await staleCloudCatalogItems(new Date(Date.now() - 60_000).toISOString())).some((row) => row.id === movie.id));
    });
    await t.test("outages cannot publish local sources or read the local catalog as fallback", async () => {
      const before = (await local.prepare("select count(*) as n from media_sources").first()).n;
      failCloud = true;
      await assert.rejects(repo.get(movie.id), (error) => error.status === 503 && !error.message.includes("private-provider-error"));
      await assert.rejects(registerTorboxPlaybackSource(local, { tvdbId: 99, mediaType: "movie", title: "Failed", torrentId: 99, fileId: 1 }));
      assert.equal((await local.prepare("select count(*) as n from media_sources").first()).n, before);
      const { createDefaultTaskExecutors } = await import("../modules/tasks/default-executors.ts");
      const dispatched = await createDefaultTaskExecutors(local).get("events.dispatch")({}, { heartbeat: async () => {} });
      assert.equal(dispatched.catalogBridgeUnavailable, true);
      assert.equal(dispatched.published, 1, "cloud outage must not stop existing local event delivery");
      failCloud = false;
    });
    await t.test("legacy asset projection writes catalog remotely and sources locally", async () => {
      const stamp = new Date().toISOString();
      await local.prepare("insert into media_assets(id,tvdb_id,media_type,scope,state,duration,created_at,updated_at) values('asset-123',123,'movie','title','stored',3600,?,?)").bind(stamp, stamp).run();
      await local.prepare("insert into media_files(id,asset_id,storage_kind,storage_key,file_name,created_at) values('file-123','asset-123','local','private-path','Movie.mp4',?)").bind(stamp).run();
      await backfillCanonicalLibrary(local);
      assert.equal((await repo.get("item_movie_tvdb_123")).runtimeSeconds, 3600);
      const enriched = await repo.get("item_movie_tvdb_123");
      await repo.upsert({ ...enriched, year: 1999, preferredTitle: "Edited title" });
      await upsertCanonicalAsset(local, "asset-123");
      assert.equal((await repo.get(enriched.id)).year, 1999);
      assert.equal((await repo.get(enriched.id)).preferredTitle, "Edited title");
      assert.equal((await local.prepare("select provider from media_sources where id='source_local_file_123'").first()).provider, "local");
      assert.equal((await local.prepare("select count(*) as n from external_ids").first()).n, 0);
    });
    await t.test("initial seed includes only source-linked catalog identities and their ancestors", async () => {
      process.env.NOVI_CATALOG_STORE = "local";
      await registerTorboxPlaybackSource(local, { tvdbId: 78, mediaType: "series", title: "Local series", seasonNumber: 1, episodeNumber: 1, torrentId: 78, fileId: 1 });
      const stamp = new Date().toISOString();
      await local.prepare("insert into library_items(id,kind,preferred_title,sort_title,state,created_at,updated_at) values('unreferenced','movie','Test','test','active',?,?)").bind(stamp, stamp).run();
      const seed = readSourceCatalogSeed(join(root, "local.sqlite3"));
      assert.ok(seed.items.some((item) => item.id === "item_series_tvdb_78"));
      assert.ok(seed.items.some((item) => item.kind === "chapter"));
      assert.ok(!seed.items.some((item) => item.id === "unreferenced"));
      assert.ok(!JSON.stringify(seed).includes("private-path"));
      process.env.NOVI_CATALOG_STORE = "supabase";
    });
    process.env.NOVI_CATALOG_STORE = "invalid";
    assert.throws(cloudCatalogEnabled, /must be local or supabase/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    local.close(); await pg.close(); await rm(root, { recursive: true, force: true });
  }
});
