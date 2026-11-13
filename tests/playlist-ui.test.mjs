import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("phone playlist rows use the full width", async () => {
  const css = await read("app/playlists/playlists.module.css");
  assert.ok(css.includes("@media(max-width:720px){.collectionList button{width:100%;max-width:none}}"));
  // The override must come after the rule that capped rows at 240px.
  assert.ok(css.lastIndexOf("max-width:none}}") > css.indexOf("max-width:240px"));
});

test("Public Playlists goes back to the Playlists tab", async () => {
  const library = await read("app/playlists/playlist-library.tsx");
  assert.ok(library.includes('mobileBack={publicBrowse ? { href: "/playlists", label: "Back to Playlists" } : undefined}'));
  assert.ok(library.includes('<AppLink className={`${styles.secondaryButton} ${styles.backLink}`} href="/playlists"><MobileIcon name="back" />Back to Playlists</AppLink>'));
  const header = await read("app/catalog-header.tsx");
  assert.ok(header.includes("<AppLink href={mobileBack.href} aria-label={mobileBack.label}>"));
});

test("users cannot make their own playlists public", async () => {
  const library = await read("app/playlists/playlist-library.tsx");
  assert.doesNotMatch(library, /playlist-public|isPublic:!selected\.isPublic/);
  assert.ok(library.includes("body:JSON.stringify({isPublic:false})"));
  assert.ok(library.includes("!publicBrowse && selected.isPublic?"));
  const route = await read("app/api/v1/playlists/[playlistId]/route.ts");
  assert.ok(route.includes('value.isPublic === true) throw new PlaylistError(403,'));
});

test("opening a playlist on phones adds a history entry so Back returns to the list", async () => {
  const library = await read("app/playlists/playlist-library.tsx");
  assert.ok(library.includes('if (selectedId && !shown) { window.history.pushState(null, "", next); pushedPlaylist.current = true; }'));
  assert.ok(library.includes('window.addEventListener("popstate", restore);'));
  assert.ok(library.includes("if (pushedPlaylist.current) { pushedPlaylist.current = false; window.history.back(); } else selectPlaylist(null);"));
  assert.match(library, /onClick=\{showAllPlaylists\}><MobileIcon name="back" \/>All playlists/);
  assert.match(await read("app/playlists/page.tsx"), /initialSelectedId=\{typeof params\.playlist === "string" \? params\.playlist : null\}/);
});
