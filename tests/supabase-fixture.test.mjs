import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { supabaseFixture } from "./fixtures/supabase.mjs";

const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";

test("the Supabase fixture runs supabase-js against the real migrations with row-level security", async (t) => {
  const supabase = await supabaseFixture();
  const restore = supabase.install();
  t.after(async () => { restore(); await supabase.close(); });
  await supabase.addUser(alice); await supabase.addUser(bob);
  const as = (id) => createClient(supabase.url, supabase.publishableKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${supabase.tokenFor(id)}` } } });
  const service = createClient(supabase.url, supabase.secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

  await t.test("insert, single, embeds, filters, order and RPC behave like PostgREST", async () => {
    const created = await as(alice).from("novi_playlists").insert({ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: alice, name: "Weekend" }).select("id,name").single();
    assert.equal(created.error, null); assert.deepEqual(created.data, { id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Weekend" });
    const item = { mediaType: "movie", mediaId: "42", title: "Movie", imageUrl: null, year: "2020", overview: "", addedAt: new Date().toISOString() };
    const added = await as(alice).rpc("novi_set_playlist_item", { p_playlist_id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", p_item: item, p_remove: false });
    assert.equal(added.error, null); assert.equal(added.data, true);
    const listed = await as(alice).from("novi_playlists").select("id,name,novi_playlist_items(media_type,media_id)").eq("user_id", alice).order("updated_at", { ascending: false });
    assert.equal(listed.error, null);
    assert.deepEqual(listed.data, [{ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Weekend", novi_playlist_items: [{ media_type: "movie", media_id: "42" }] }]);
    const missing = await as(alice).from("novi_playlists").select("id").eq("id", "nope").maybeSingle();
    assert.equal(missing.error, null); assert.equal(missing.data, null);
    const counted = await service.from("novi_playlists").select("id", { count: "exact", head: true });
    assert.equal(counted.count, 1);
    const filtered = await service.from("novi_playlists").select("id").in("id", ["playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "other"]).or("name.eq.Weekend,name.eq.Other");
    assert.deepEqual(filtered.data, [{ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]);
  });

  await t.test("row-level security hides other accounts' rows and rejects their writes", async () => {
    assert.deepEqual((await as(bob).from("novi_playlists").select("id")).data, []);
    const stolen = await as(bob).from("novi_playlists").insert({ id: "playlist_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", user_id: alice, name: "Not mine" });
    assert.ok(stolen.error, "a write for another account fails the policy check");
    const updated = await as(bob).from("novi_playlists").update({ name: "Renamed" }).eq("id", "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").select("id");
    assert.deepEqual(updated.data, []);
    assert.equal((await service.from("novi_playlists").select("name").eq("id", "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").single()).data.name, "Weekend");
  });

  await t.test("upserts merge, deletes return rows, and constraint errors carry Postgres codes", async () => {
    const merged = await as(alice).from("novi_playlists").upsert({ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: alice, name: "Merged" }, { onConflict: "id" }).select("name");
    assert.deepEqual(merged.data, [{ name: "Merged" }]);
    const duplicate = await as(alice).from("novi_playlists").insert({ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: alice, name: "Again" });
    assert.equal(duplicate.error?.code, "23505");
    const removed = await as(alice).from("novi_playlists").delete().eq("id", "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").select("id");
    assert.deepEqual(removed.data, [{ id: "playlist_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]);
    assert.equal((await service.from("novi_playlist_items").select("media_id")).data.length, 0, "items cascade with their playlist");
  });

  await t.test("a forced failure surfaces as a Supabase error", async () => {
    supabase.failNext(() => new Response(JSON.stringify({ code: "TEST", message: "unavailable" }), { status: 503 }));
    const failed = await service.from("novi_playlists").insert({ id: "playlist_cccccccc-cccc-4ccc-8ccc-cccccccccccc", user_id: alice, name: "Fails" });
    assert.equal(failed.error?.code, "TEST");
  });
});
