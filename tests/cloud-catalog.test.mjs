import assert from "node:assert/strict";
import { test } from "node:test";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import { D1LibraryItemRepository } from "../modules/media-items/repository.ts";
import { registerTorboxPlaybackSource } from "../modules/media-sources/transient-registration.ts";
import { MetadataManager } from "../modules/metadata/manager.ts";
import { staleCloudCatalogItems } from "../modules/media-items/cloud-catalog.ts";

test("the Supabase catalog owns items, external IDs and metadata", async (t) => {
  const supabase = await supabaseFixture({ serverId: "catalog-family" });
  const keys = [...Object.keys(supabase.env), "NOVI_EVENT_STORE"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, supabase.env, { NOVI_EVENT_STORE: "supabase" });
  const uninstall = supabase.install();
  t.after(async () => {
    uninstall(); await supabase.close();
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const unavailable = () => supabase.failNext(() => Response.json({ code: "TEST_UNAVAILABLE", message: "private-provider-error" }, { status: 400 }));
  const repo = new D1LibraryItemRepository();
  let movie;

  await t.test("registration and lookup need no local database; authoritative titles survive re-registration", async () => {
    const id = await registerTorboxPlaybackSource(undefined, { tvdbId: 42, mediaType: "movie", title: "Cloud title", torrentId: 11, fileId: 1, fileName: "Movie.mp4" });
    movie = await repo.get(id);
    assert.equal(movie.preferredTitle, "Cloud title");
    assert.equal((await repo.findByExternalId("tvdb", "42")).id, id);
    await repo.upsert({ ...movie, preferredTitle: "Authoritative title" });
    await registerTorboxPlaybackSource(undefined, { tvdbId: 42, mediaType: "movie", title: "Old release title", torrentId: 11, fileId: 1 });
    assert.equal((await repo.get(id)).preferredTitle, "Authoritative title");
    await repo.putExternalId({ itemId: id, provider: "imdb", externalId: "tt42", createdAt: movie.createdAt, updatedAt: movie.updatedAt });
    assert.equal((await repo.findByExternalId("imdb", "tt42")).id, id);
  });

  await t.test("series hierarchy keeps episode order", async () => {
    for (const episodeNumber of [9, 2]) await registerTorboxPlaybackSource(undefined, { tvdbId: 77, mediaType: "series", title: "Series", seasonNumber: 1, episodeNumber, torrentId: 77, fileId: episodeNumber });
    assert.deepEqual((await repo.listChildren("item_series_tvdb_77_season_1")).map((item) => item.indexNumber), [2, 9]);
    assert.equal((await repo.get("item_series_tvdb_77_s1_e2")).parentId, "item_series_tvdb_77_season_1");
  });

  await t.test("metadata replacement selects values, records an event and bumps the revision", async () => {
    const manager = new MetadataManager(undefined).register({ providerId: "tvdb", order: 1, supports: () => true, refresh: async () => ({ values: { overview: "Cloud metadata" }, providerRevision: "v1", fetchedAt: new Date().toISOString() }) });
    const result = await manager.refresh(movie, { language: "en", externalIds: { tvdb: "42" } });
    assert.equal(result.updated, true);
    assert.equal((await supabase.pg.query("select value_json from novi_catalog_metadata where item_id=$1", [movie.id])).rows[0].value_json, "Cloud metadata");
    assert.equal((await supabase.pg.query("select count(*)::int as n from novi_catalog_events where server_id='catalog-family'")).rows[0].n, 1);
    assert.equal((await repo.get(movie.id)).metadataRevision, 2);
    assert.ok(!(await staleCloudCatalogItems(new Date(Date.now() - 60_000).toISOString())).some((row) => row.id === movie.id));
    const unchanged = await new MetadataManager(undefined).refresh(movie, { language: "en", externalIds: {} });
    assert.deepEqual(unchanged.values.map((value) => value.value), ["Cloud metadata"]);
  });

  await t.test("outages fail without leaking provider errors", async () => {
    unavailable();
    await assert.rejects(repo.get(movie.id), (error) => error.status === 503 && !error.message.includes("private-provider-error"));
    unavailable();
    await assert.rejects(registerTorboxPlaybackSource(undefined, { tvdbId: 99, mediaType: "movie", title: "Failed", torrentId: 99, fileId: 1 }));
    assert.equal(await repo.get("item_movie_tvdb_99"), null, "a failed catalog write publishes nothing");
  });
});
