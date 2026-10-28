import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { createPlaylist, addPlaylistItem, setPlaylistPublic } from "../modules/playlists/store.ts";

test("compiled playlist routes scope the actor, validate input, and render navigation", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-playlist-api-")); const database = createLocalD1(join(root, "test.sqlite3"));
  const previous = globalThis.__NOVI_RUNTIME_BINDINGS__; const auth = process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  process.env.NOVI_AUTH_DISABLED_FOR_TESTS = "1"; globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
  try {
    const { default: worker } = await import(`../dist/server/index.js?playlist-api=${Date.now()}`);
    const request = (path, method = "GET", value) => worker.fetch(new Request(`http://localhost${path}`, { method, ...(value !== undefined ? { headers: { "content-type": "application/json" }, body: typeof value === "string" ? value : JSON.stringify(value) } : {}) }), { DB: database, ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    const foreign = await createPlaylist("another-user", "Private playlist");
    for (const method of ["GET", "PATCH", "DELETE"]) assert.equal((await request(`/api/v1/playlists/${foreign.id}`, method, method === "PATCH" ? { name: "Stolen" } : undefined)).status, 404);
    for (const method of ["PUT", "DELETE"]) assert.equal((await request(`/api/v1/playlists/${foreign.id}/items`, method, { mediaType: "movie", mediaId: "101", title: "Movie" })).status, 404);
    assert.equal((await request("/api/v1/playlists", "POST", "{bad json")).status, 400);
    assert.equal((await request("/api/v1/playlists", "POST", { name: " " })).status, 400);
    const created = await request("/api/v1/playlists", "POST", { name: "My favorites", userId: "another-user" });
    assert.equal(created.status, 201); const { playlist } = await created.json();
    const item = { mediaType: "movie", mediaId: "101", title: "Favorite movie", imageUrl: null, year: "2024", overview: null };
    assert.equal((await request(`/api/v1/playlists/${playlist.id}/items`, "PUT", item)).status, 200);
    const list = await (await request("/api/v1/playlists?mediaType=movie&mediaId=101")).json();
    assert.equal(list.playlists.length, 1); assert.equal(list.playlists[0].containsItem, true);
    const detail = await (await request(`/api/v1/playlists/${playlist.id}`)).json(); assert.equal(detail.items[0].title, item.title);
    assert.equal((await request(`/api/v1/playlists/${foreign.id}/transfer`,"POST",{source:"mine",targetId:playlist.id})).status,404);
    assert.equal((await request(`/api/v1/playlists/${foreign.id}/transfer`,"POST",{source:"public",targetId:playlist.id})).status,404);
    await addPlaylistItem("another-user",foreign.id,{...item,mediaId:"202",title:"Public movie"});
    await setPlaylistPublic("another-user",foreign.id,true);
    const publicRows=await (await request("/api/v1/playlists/public")).json(); assert.equal(publicRows.playlists.length,42);
    assert.equal((await request(`/api/v1/playlists/${foreign.id}`,"PATCH",{isPublic:false})).status,404);
    const publicDetail=await (await request(`/api/v1/playlists/public/${foreign.id}`)).json();assert.equal(publicDetail.items[0].title,"Public movie");assert.equal(publicDetail.playlist.user_id,undefined);
    const merged=await (await request(`/api/v1/playlists/${foreign.id}/transfer`,"POST",{source:"public",targetId:playlist.id,userId:"another-user"})).json();assert.equal(merged.addedCount,1);
    const repeated=await (await request(`/api/v1/playlists/${foreign.id}/transfer`,"POST",{source:"public",targetId:playlist.id})).json();assert.equal(repeated.addedCount,0);
    const copied=await (await request(`/api/v1/playlists/collection_harry-potter/transfer`,"POST",{source:"public"})).json();assert.equal(copied.playlist.itemCount,8);assert.equal(copied.playlist.isPublic,false);
    assert.equal((await request(`/api/v1/playlists/${copied.playlist.id}`,"PATCH",{isPublic:true})).status,200);
    assert.equal((await request(`/api/v1/playlists/${copied.playlist.id}`,"PATCH",{isPublic:"yes"})).status,400);
    assert.equal((await request("/playlists/public")).status,200);
    const linkedPage = await request(`/playlists/public?playlist=${foreign.id}`);
    assert.equal(linkedPage.status,200); assert.ok((await linkedPage.text()).includes(foreign.id));
    const page = await request("/playlists"); assert.equal(page.status, 200); assert.match(await page.text(), /Playlists/);
    assert.equal((await request(`/api/v1/playlists/${playlist.id}/items`, "DELETE", item)).status, 200);
    assert.equal((await request(`/api/v1/playlists/${playlist.id}`, "DELETE")).status, 200);
  } finally { globalThis.__NOVI_RUNTIME_BINDINGS__ = previous; if (auth === undefined) delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; else process.env.NOVI_AUTH_DISABLED_FOR_TESTS = auth; database.close(); await rm(root, { recursive: true, force: true }); }
});
