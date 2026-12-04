import "./fixtures/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import { addPlaylistItem, createPlaylist, deletePlaylist, getPlaylist, listPlaylists, removePlaylistItem, renamePlaylist, validateItem, validateName } from "../modules/playlists/store.ts";

const item = { mediaType: "movie", mediaId: "123", title: "Test movie", imageUrl: "https://example.com/poster.jpg", year: "2026", overview: "Test synopsis" };
const missing = (error) => error.status === 404;
const alice = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const bob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
test("playlists persist, isolate users, deduplicate items and delete children", async (t) => {
  const supabase = await supabaseFixture();
  const restore = supabase.install();
  t.after(async () => { restore(); await supabase.close(); });
  for (const id of [alice, bob]) await supabase.addUser(id);
  const as = (id, run) => supabase.as(id, run);
  const mine = await as(alice, () => createPlaylist(alice, "Favorites")); const theirs = await as(bob, () => createPlaylist(bob, "Favorites"));
  await as(alice, async () => { await addPlaylistItem(alice, mine.id, item); await addPlaylistItem(alice, mine.id, { ...item, mediaId: "000123" }); });
  assert.equal((await as(alice, () => getPlaylist(alice, mine.id))).items.length, 1, "a padded ID is the same title");
  assert.equal((await as(alice, () => listPlaylists(alice, item)))[0].containsItem, true);
  assert.deepEqual((await as(bob, () => listPlaylists(bob))).map((playlist) => playlist.id), [theirs.id]);
  await as(bob, async () => {
    await assert.rejects(getPlaylist(bob, mine.id), missing);
    await assert.rejects(renamePlaylist(bob, mine.id, "Stolen"), missing);
    await assert.rejects(addPlaylistItem(bob, mine.id, { ...item, mediaId: "456" }), missing);
    await assert.rejects(removePlaylistItem(bob, mine.id, item), missing);
    await assert.rejects(deletePlaylist(bob, mine.id), missing);
    await assert.rejects(createPlaylist(alice, "Denied"), (error) => error.status === 409, "an account cannot write as another account");
  });
  await as(alice, async () => {
    assert.equal((await getPlaylist(alice, mine.id)).items.length, 1);
    await renamePlaylist(alice, mine.id, "Keep forever");
    const saved = await getPlaylist(alice, mine.id); assert.equal(saved.playlist.name, "Keep forever"); assert.equal(saved.items[0].overview, item.overview);
    await addPlaylistItem(alice, mine.id, { ...item, mediaType: "series" });
    await removePlaylistItem(alice, mine.id, item); assert.equal((await getPlaylist(alice, mine.id)).items[0].mediaType, "series");
    await deletePlaylist(alice, mine.id);
    await assert.rejects(getPlaylist(alice, mine.id), missing);
  });
  assert.equal((await supabase.pg.query("select count(*)::int as n from public.novi_playlist_items where playlist_id = $1", [mine.id])).rows[0].n, 0, "items are deleted with their playlist");
  assert.equal((await as(bob, () => listPlaylists(bob))).length, 1);
});
test("playlist validation rejects malformed and oversized inputs", () => {
  for (const name of [null,"", " ",[],"x".repeat(121)]) assert.throws(()=>validateName(name));
  assert.equal(validateName("  Favorites  "),"Favorites");
  for (const bad of [null,[],{...item,mediaType:"book"},{...item,mediaId:"-1"},{...item,mediaId:"0"},{...item,mediaId:"1e2"},{...item,title:""},{...item,title:"x".repeat(241)},{...item,imageUrl:"javascript:alert(1)"},{...item,imageUrl:"http://example.com"},{...item,year:2026},{...item,overview:"x".repeat(4001)}]) assert.throws(()=>validateItem(bad));
  assert.equal(validateItem({...item,imageUrl:null,year:null}).imageUrl,null);
});
