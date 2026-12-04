import assert from "node:assert/strict";
import { test } from "node:test";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import { D1MediaSourceRepository } from "../modules/media-sources/repository.ts";
import { TorBoxMediaSourceProvider } from "../modules/media-sources/torbox-provider.ts";
import { registerTorboxPlaybackSource } from "../modules/media-sources/transient-registration.ts";
import { sourceByProviderKey, sourceRecord, sourceStreamRecords, updateSourceProbe, probeStreamRecords } from "../modules/media-sources/cloud-store.ts";

test("Supabase source records and probe facts stay authoritative and server-only", async (t) => {
  const supabase = await supabaseFixture({ serverId: "home" });
  const original = Object.fromEntries(Object.keys(supabase.env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, supabase.env);
  const uninstall = supabase.install();
  t.after(async () => {
    uninstall(); await supabase.close();
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const { pg } = supabase;
  const upsert = (sources, streams = null, server = "home") => pg.query("select novi_upsert_sources($1,$2::jsonb,$3::jsonb)", [server, JSON.stringify(sources), streams === null ? null : JSON.stringify(streams)]);
  const repo = new D1MediaSourceRepository(); let id; let source;

  await t.test("TorBox registration and lookups", async () => {
    id = await registerTorboxPlaybackSource(undefined, { tvdbId: 42, mediaType: "movie", title: "Movie", torrentId: 11, fileId: 2, fileName: "Movie.mkv" });
    source = (await repo.listForItem(id, true))[0]; assert.equal(source.id, "source_torbox_11_2"); assert.equal(source.provider, "torbox");
    assert.equal((await repo.get(source.id)).displayName, "Movie.mkv");
    assert.equal((await sourceByProviderKey(undefined, "torbox", "11:2")).item_id, id);
    const command = await new TorBoxMediaSourceProvider(undefined).open(source, { requestId: "open-test" }); assert.equal(command.providerKey, "11:2");
    assert.equal((await new TorBoxMediaSourceProvider(undefined).resolve({ itemId: id }, {}))[0].id, source.id);
  });

  await t.test("probe header and complete stream facts persist atomically; partial source writes preserve them", async () => {
    const streams = probeStreamRecords(source.id, [{ index: 0, codecType: "video", codecName: "hevc", width: 1920, height: 1080, bitDepth: 10, colorTransfer: "smpte2084", default: true }]);
    await updateSourceProbe(undefined, source.id, { container: "mkv", size: 1000, duration_seconds: 100, overall_bit_rate: 80, probe_version: 2 }, streams);
    assert.equal((await repo.get(source.id)).streams[0].bitDepth, 10); assert.equal((await repo.get(source.id)).streams[0].isDefault, true);
    assert.equal((await sourceStreamRecords(undefined, source.id))[0].color_transfer, "smpte2084");
    await registerTorboxPlaybackSource(undefined, { tvdbId: 42, mediaType: "movie", title: "Movie", torrentId: 11, fileId: 2, fileName: "Movie.mkv" });
    assert.equal((await repo.get(source.id)).probeVersion, 2); assert.equal((await repo.get(source.id)).durationSeconds, 100);
    await assert.rejects(upsert([{ id: source.id, display_name: "Should roll back" }], [{ ...streams[0], source_id: "other-source" }]), /Invalid stream scope/);
    assert.equal((await sourceRecord(undefined, source.id)).display_name, "Movie.mkv");
    assert.equal((await sourceStreamRecords(undefined, source.id)).length, 1);
  });

  await t.test("catalog/source foreign keys, provider uniqueness and role access enforce scope", async () => {
    await assert.rejects(upsert([{ id: "orphan", item_id: "absent", provider: "local", provider_key: "private", protocol: "file", display_name: "X", fingerprint: "x" }]), /foreign key/);
    const row = await sourceRecord(undefined, source.id);
    await assert.rejects(upsert([{ ...row, id: "duplicate" }]), /unique constraint/);
    await assert.rejects(upsert([{ ...row, server_id: "away" }]), /scope/);
    await assert.rejects(upsert([{ ...row, item_id: id }], null, "away"), /scope/);
    await pg.query("select novi_upsert_catalog('away',$1::jsonb,'[]'::jsonb)", [JSON.stringify([{ id, kind: "movie", preferred_title: "Away", sort_title: "away", state: "active" }])]);
    const { server_id, ...other } = row; void server_id;
    await upsert([{ ...other, display_name: "Other server source" }], null, "away");
    assert.equal((await repo.get(source.id)).displayName, "Movie.mkv");
    for (const client of [supabase.clientFor("11111111-1111-4111-8111-111111111111")]) {
      assert.ok((await client.from("novi_media_sources").select("id")).error, "signed-in accounts cannot read sources");
      assert.ok((await client.from("novi_media_streams").select("id")).error);
      assert.ok((await client.rpc("novi_upsert_sources", { p_server_id: "home", p_sources: [], p_streams: null })).error);
    }
  });

  await t.test("availability updates and outages", async () => {
    await repo.setAvailability(source.id, false, "gone"); assert.equal((await sourceRecord(undefined, source.id)).last_error, "gone");
    assert.equal((await repo.listForItem(id, true)).length, 0);
    await assert.rejects(new TorBoxMediaSourceProvider(undefined).open(source, { requestId: "open-test" }), /unavailable/);
    supabase.failNext(() => Response.json({ message: "private-source-provider-error" }, { status: 400 }));
    await assert.rejects(repo.get(source.id), (error) => error.code === "source_storage_unavailable" && !error.message.includes("private-source-provider-error"));
    supabase.failNext(() => Response.json({ message: "unavailable" }, { status: 400 }));
    await assert.rejects(sourceByProviderKey(undefined, "torbox", "11:2"));
  });
});
