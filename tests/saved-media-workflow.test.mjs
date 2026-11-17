import assert from "node:assert/strict";
import test from "node:test";
import { emptyDraft, selectTorrent, selectedMappings, draftError } from "../app/settings/saved-media-workflow.ts";
const torrent = { id: 7, hash: "a".repeat(40), name: "Collection", ready: true, airlocked: false, size: 500, files: [{ id: 0, name: "Film.Extended.1080p.mkv", size: 100, edition: "extended" }] };
test("single-file inspection selects file zero but multiple-file packs require deliberate selection", () => {
 const draft = selectTorrent({ ...emptyDraft(), edition: "extended" }, torrent, true);
 assert.equal(draft.fileId, 0); assert.equal(draft.label, "Extended \u00b7 1080p"); assert.equal(draftError(draft, true), null);
 const pack = selectTorrent(draft, { ...torrent, hash: "b".repeat(40), files: [...torrent.files, { ...torrent.files[0], id: 2, name: "Second film.mkv" }] }, true);
 assert.equal(pack.fileId, null); assert.match(draftError(pack, true), /Select the complete/);
 assert.equal(pack.mappingSaved, false);
});

test("TV pack labels use quality without a misleading unknown-edition prefix", () => {
 assert.equal(selectTorrent(emptyDraft(), { ...torrent, name: "Show.S01.COMPLETE.720p" }, false).label, "720p");
 assert.equal(selectTorrent(emptyDraft(), { ...torrent, name: "Show pack" }, false).label, "Saved episodes");
});
test("status refresh rematches file identity and clears ambiguous or missing selections", () => {
 const draft = selectTorrent(emptyDraft(), torrent, true);
 const reordered = selectTorrent(draft, { ...torrent, files: [{ ...torrent.files[0], id: 3 }] }, true);
 assert.equal(reordered.fileId, 3);
 const ambiguous = selectTorrent(draft, { ...torrent, files: [torrent.files[0], { ...torrent.files[0], id: 9 }] }, true);
 assert.equal(ambiguous.fileId, null);
 const gone = selectTorrent(draft, { ...torrent, files: [] }, true); assert.equal(gone.fileId, null);
});
test("TV review preserves explicit labels, clears mappings for new packs and rejects duplicate file assignments", () => {
 const draft = { ...emptyDraft(), edition: "unknown", label: "My show pack", labelEdited: true, torrent, mappings: [{ season: 1, episode: 1, name: "One", fileId: 0 }, { season: 1, episode: 2, name: "Two", fileId: 0 }] };
 assert.match(draftError(draft, false), /separate file/);
 const partial = { ...draft, mappings: [draft.mappings[0], { ...draft.mappings[1], fileId: null }] };
 assert.equal(selectedMappings(partial, false).length, 1); assert.equal(draftError(partial, false), null);
 const other = selectTorrent(partial, { ...torrent, hash: "c".repeat(40) }, false);
 assert.equal(other.mappings.length, 0); assert.equal(other.label, "My show pack");
});

test("a preparing torrent gains its sole video on refresh without silently replacing a previous file", () => {
 const preparing = selectTorrent(emptyDraft(), { ...torrent, ready: false, files: [] }, true);
 const ready = selectTorrent(preparing, torrent, true); assert.equal(ready.fileId, 0);
 const changed = selectTorrent(ready, { ...torrent, files: [{ ...torrent.files[0], id: 2, name: "Other movie.mkv" }] }, true);
 assert.equal(changed.fileId, null); assert.match(draftError(changed, true), /Select the complete/);
});
