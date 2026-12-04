import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { D1MediaSourceRepository } from "../modules/media-sources/repository.ts";
import { TorBoxMediaSourceProvider } from "../modules/media-sources/torbox-provider.ts";
import { registerTorboxPlaybackSource, registerAudiobookPlaybackSource } from "../modules/media-sources/transient-registration.ts";
import { upsertCanonicalAsset, canonicalConsistency } from "../modules/media-items/backfill.ts";
import { cloudSourcesEnabled, sourceByProviderKey, sourceRecord, sourceStreamRecords, updateSourceProbe, probeStreamRecords, setAssetSourcesAvailability } from "../modules/media-sources/cloud-store.ts";

test("cloud source records and probe facts remain authoritative and server-only", async (t) => {
  const keys = ["NOVI_SOURCE_STORE", "NOVI_CATALOG_STORE", "NOVI_QUEUE_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]])); const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_SOURCE_STORE: "supabase", NOVI_CATALOG_STORE: "supabase", NOVI_QUEUE_STORE: "local", SUPABASE_URL: "https://sources.example.test", SUPABASE_SECRET_KEY: "server-source-key", NOVI_SERVER_ID: "home" });
  const root = await mkdtemp(join(tmpdir(), "novi-cloud-sources-")); const local = createLocalD1(join(root, "local.sqlite3")); const pg = freshPGlite();
  let failCloud = false;
  await ensureNoviSchema(local);
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202610170002_catalog.sql", import.meta.url), "utf8"));
  const migration = await readFile(new URL("../supabase/migrations/202610170003_sources.sql", import.meta.url), "utf8");
  await pg.exec(migration); await pg.exec(migration);
  const upsert = (sources, streams = null, server = "home") => pg.query("select novi_upsert_sources($1,$2::jsonb,$3::jsonb)", [server, JSON.stringify(sources), streams === null ? null : JSON.stringify(streams)]);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    assert.equal(url.origin, "https://sources.example.test"); assert.equal(request.headers.get("apikey"), "server-source-key");
    if (failCloud) return Response.json({ message: "private-source-provider-error" }, { status: 400 });
    try {
      const name = url.pathname.split("/").at(-1);
      if (url.pathname.includes("/rpc/")) {
        assert.ok(["novi_upsert_catalog", "novi_upsert_sources"].includes(name)); const body = await request.json(); assert.equal(body.p_server_id, "home");
        const values = Object.values(body).map((value) => value !== null && typeof value === "object" ? JSON.stringify(value) : value);
        const rows = await pg.query(`select public.${name}(${values.map((_, i) => `$${i + 1}`).join(",")}) as result`, values);
        return Response.json(rows.rows[0].result ?? null);
      }
      assert.ok(["novi_media_sources", "novi_media_streams"].includes(name));
      assert.equal(url.searchParams.get("server_id"), "eq.home");
      const values = []; const conditions = [];
      for (const [key, value] of url.searchParams) {
        if (["select", "order"].includes(key)) continue;
        assert.match(key, /^[a-z_]+$/); assert.ok(value.startsWith("eq.")); values.push(value.slice(3)); conditions.push(`${key}=$${values.length}`);
      }
      const order = url.searchParams.get("order")?.split(",").map((value) => { const [key] = value.split("."); assert.match(key, /^[a-z_]+$/); return key; }).join(",");
      const result = await pg.query(`select * from public.${name} where ${conditions.join(" and ")}${order ? ` order by ${order}` : ""}`, values);
      return Response.json(result.rows);
    } catch (error) { return Response.json({ message: error.message }, { status: 400 }); }
  };
  try {
    const repo = new D1MediaSourceRepository(); let id; let source;
    await t.test("TorBox registration and lookups need no SQLite; worker imports still retain FK identities", async () => {
      id = await registerTorboxPlaybackSource(undefined, { tvdbId: 42, mediaType: "movie", title: "Movie", torrentId: 11, fileId: 2, fileName: "Movie.mkv" });
      source = (await repo.listForItem(id, true))[0]; assert.equal(source.id, "source_torbox_11_2"); assert.equal(source.provider, "torbox");
      const identity = await local.prepare("select * from media_sources where id=?").bind(source.id).first(); assert.equal(identity, null);
      assert.equal((await local.prepare("select count(*) as n from library_items").first()).n, 0);
      await local.prepare("insert into library_items(id,kind,preferred_title,sort_title,state,created_at,updated_at) values(?,'movie','Stale','stale','active','2026-01-01','2026-01-01')").bind(id).run();
      await local.prepare("insert into media_sources(id,item_id,provider,provider_key,protocol,display_name,fingerprint,created_at,updated_at) values(?,?,'torbox','stale-decoy','https','Stale local source','decoy','2026-01-01','2026-01-01')").bind(source.id,id).run();
      assert.equal((await repo.get(source.id)).displayName, "Movie.mkv");
      assert.equal((await sourceByProviderKey(undefined, "torbox", "11:2")).item_id, id);
      const command = await new TorBoxMediaSourceProvider(undefined).open(source, { requestId: "open-test" }); assert.equal(command.providerKey, "11:2");
      assert.equal((await new TorBoxMediaSourceProvider(undefined).resolve({ itemId: id }, {}))[0].id, source.id);
      const chapter = await registerAudiobookPlaybackSource(local, { bookId: "book", title: "Book", assetId: "audio-1", fileName: "Chapter.m4b", chapterIndex: 1, chapterTitle: "Start", durationSeconds: 25 });
      assert.equal((await repo.listForItem(chapter, true))[0].durationSeconds, 25);
    });
    await t.test("probe header and complete stream facts persist atomically; partial source writes preserve them", async () => {
      const streams = probeStreamRecords(source.id, [{ index: 0, codecType: "video", codecName: "hevc", width: 1920, height: 1080, bitDepth: 10, colorTransfer: "smpte2084", default: true }]);
      await updateSourceProbe(undefined, source.id, { container: "mkv", size: 1000, duration_seconds: 100, overall_bit_rate: 80, probe_version: 2 }, streams);
      assert.equal((await repo.get(source.id)).streams[0].bitDepth, 10); assert.equal((await repo.get(source.id)).streams[0].isDefault, true);
      assert.equal((await sourceStreamRecords(undefined, source.id))[0].color_transfer, "smpte2084");
      await registerTorboxPlaybackSource(local, { tvdbId: 42, mediaType: "movie", title: "Movie", torrentId: 11, fileId: 2, fileName: "Movie.mkv" });
      assert.equal((await repo.get(source.id)).probeVersion, 2); assert.equal((await repo.get(source.id)).durationSeconds, 100);
      await assert.rejects(upsert([{ id: source.id, display_name: "Should roll back" }], [{ ...streams[0], source_id: "other-source" }]), /Invalid stream scope/);
      assert.equal((await sourceRecord(local, source.id)).display_name, "Movie.mkv");
      assert.equal((await sourceStreamRecords(undefined, source.id)).length, 1);
    });
    await t.test("catalog/source foreign keys, provider uniqueness and role access enforce scope", async () => {
      await assert.rejects(upsert([{ id: "orphan", item_id: "absent", provider: "local", provider_key: "private", protocol: "file", display_name: "X", fingerprint: "x" }]), /foreign key/);
      const row = await sourceRecord(local, source.id);
      await assert.rejects(upsert([{ ...row, id: "duplicate" }]), /unique constraint/);
      await assert.rejects(upsert([{ ...row, server_id: "away" }]), /scope/);
      await assert.rejects(upsert([{ ...row, item_id: id }], null, "away"), /scope/);
      await pg.query("select novi_upsert_catalog('away',$1::jsonb,'[]'::jsonb)", [JSON.stringify([{ id, kind: "movie", preferred_title: "Away", sort_title: "away", state: "active" }])]);
      const { server_id, ...other } = row; void server_id;
      await upsert([{ ...other, display_name: "Other server source" }], null, "away");
      assert.equal((await repo.get(source.id)).displayName, "Movie.mkv");
      for (const role of ["anon", "authenticated"]) {
        await pg.exec(`set role ${role}`);
        await assert.rejects(pg.query("select * from novi_media_sources"), /permission denied/);
        await assert.rejects(pg.query("select * from novi_media_streams"), /permission denied/);
        await assert.rejects(upsert([]), /permission denied/);
        await pg.exec("reset role");
      }
      await pg.exec("set role service_role"); assert.equal((await pg.query("select count(*)::int as n from novi_media_sources where server_id='home'")).rows[0].n, 2); await pg.exec("reset role");
    });
    await t.test("legacy asset projection imports local probe facts and availability updates remotely", async () => {
      const stamp = new Date().toISOString();
      await local.prepare("insert into media_assets(id,tvdb_id,media_type,scope,state,duration,created_at,updated_at) values('asset-123',123,'movie','title','stored',300,?,?)").bind(stamp, stamp).run();
      await local.prepare("insert into media_files(id,asset_id,storage_kind,storage_key,file_name,created_at) values('file-123','asset-123','local','private-path','Movie.mp4',?)").bind(stamp).run();
      await local.prepare("insert into media_streams(id,asset_id,stream_index,codec_type,codec_name,color_transfer,bit_depth) values('asset-123:0','asset-123',0,'video','h264','bt709',8)").run();
      await upsertCanonicalAsset(local, "asset-123");
      const projected = (await repo.listForItem("item_movie_tvdb_123", true))[0]; assert.equal(projected.streams[0].codec, "h264"); assert.equal(projected.streams[0].bitDepth, 8);
      assert.equal((await canonicalConsistency(local)).consistent, true);
      assert.doesNotMatch(JSON.stringify(await sourceRecord(local, projected.id)), /private-path/);
      await setAssetSourcesAvailability(local, "asset-123", false); assert.equal((await repo.listForItem("item_movie_tvdb_123", true)).length, 0);
      await repo.setAvailability(source.id, false, "gone"); assert.equal((await sourceRecord(local, source.id)).last_error, "gone");
      await assert.rejects(new TorBoxMediaSourceProvider(undefined).open(source, { requestId: "open-test" }), /unavailable/);
    });
    await t.test("cloud outages never read or publish local fallback records", async () => {
      const count = (await local.prepare("select count(*) as n from media_sources").first()).n;
      failCloud = true;
      await assert.rejects(repo.get(source.id), (error) => error.code === "source_storage_unavailable" && !error.message.includes("private-source-provider-error"));
      await assert.rejects(sourceByProviderKey(undefined, "torbox", "11:2"));
      await assert.rejects(registerTorboxPlaybackSource(local, { tvdbId: 99, mediaType: "movie", title: "Failed", torrentId: 99, fileId: 1 }));
      assert.equal((await local.prepare("select count(*) as n from media_sources").first()).n, count);
      failCloud = false;
      process.env.NOVI_CATALOG_STORE = "local"; assert.throws(cloudSourcesEnabled); process.env.NOVI_CATALOG_STORE = "supabase";
      process.env.NOVI_SOURCE_STORE = "invalid"; assert.throws(cloudSourcesEnabled);
    });
  } finally {
    globalThis.fetch = originalFetch; for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    local.close(); await pg.close(); await rm(root, { recursive: true, force: true });
  }
});
