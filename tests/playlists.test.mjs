import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { BackupService } from "../modules/backups/service.ts";
import { addPlaylistItem, createPlaylist, deletePlaylist, getPlaylist, listPlaylists, removePlaylistItem, renamePlaylist, validateItem, validateName } from "../modules/playlists/store.ts";

const item = { mediaType: "movie", mediaId: "123", title: "Test movie", imageUrl: "https://example.com/poster.jpg", year: "2026", overview: "Test synopsis" };
const missing = (error) => error.status === 404;
test("playlists persist, isolate users, deduplicate items and delete children", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-playlists-")); const path = join(root,"test.sqlite3"); let database = createLocalD1(path);
  const previous = globalThis.__NOVI_RUNTIME_BINDINGS__; globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
  try {
    const alice = await createPlaylist("alice","Favorites"); const bob = await createPlaylist("bob","Favorites");
    await addPlaylistItem("alice",alice.id,item); await addPlaylistItem("alice",alice.id,{...item,mediaId:"000123"});
    assert.equal((await getPlaylist("alice",alice.id)).items.length,1);
    assert.equal((await listPlaylists("alice",item))[0].containsItem,true);
    assert.deepEqual((await listPlaylists("bob")).map(p=>p.id),[bob.id]);
    await assert.rejects(getPlaylist("bob",alice.id),missing);
    await assert.rejects(renamePlaylist("bob",alice.id,"Stolen"),missing);
    await assert.rejects(addPlaylistItem("bob",alice.id,{...item,mediaId:"456"}),missing);
    await assert.rejects(removePlaylistItem("bob",alice.id,item),missing);
    await assert.rejects(deletePlaylist("bob",alice.id),missing);
    assert.equal((await getPlaylist("alice",alice.id)).items.length,1);
    await renamePlaylist("alice",alice.id,"Keep forever");
    database.close(); database = createLocalD1(path); globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
    const saved = await getPlaylist("alice",alice.id); assert.equal(saved.playlist.name,"Keep forever"); assert.equal(saved.items[0].overview,item.overview);
    await addPlaylistItem("alice",alice.id,{...item,mediaType:"series"});
    await removePlaylistItem("alice",alice.id,item); assert.equal((await getPlaylist("alice",alice.id)).items[0].mediaType,"series");
    const backups = new BackupService(database); const backup = await backups.create("test","alice");
    await deletePlaylist("alice",alice.id);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM user_playlist_items WHERE playlist_id=?").bind(alice.id).first()).count,0);
    await assert.rejects(getPlaylist("alice",alice.id),missing); assert.equal((await listPlaylists("bob")).length,1);
    await backups.restore(backup.id,"alice"); assert.equal((await getPlaylist("alice",alice.id)).items[0].mediaType,"series");
    await assert.rejects(createPlaylist("","Denied"),(error)=>error.status===401);
  } finally { globalThis.__NOVI_RUNTIME_BINDINGS__ = previous; database.close(); await rm(root,{recursive:true,force:true}); }
});
test("playlist validation rejects malformed and oversized inputs", () => {
  for (const name of [null,"", " ",[],"x".repeat(121)]) assert.throws(()=>validateName(name));
  assert.equal(validateName("  Favorites  "),"Favorites");
  for (const bad of [null,[],{...item,mediaType:"book"},{...item,mediaId:"-1"},{...item,mediaId:"0"},{...item,mediaId:"1e2"},{...item,title:""},{...item,title:"x".repeat(241)},{...item,imageUrl:"javascript:alert(1)"},{...item,imageUrl:"http://example.com"},{...item,year:2026},{...item,overview:"x".repeat(4001)}]) assert.throws(()=>validateItem(bad));
  assert.equal(validateItem({...item,imageUrl:null,year:null}).imageUrl,null);
});
