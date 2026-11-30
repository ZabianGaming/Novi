import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

// The phone-only home carousel hides above 720px. A player dialog rendered inside it
// vanished on landscape rotation while the page stayed inert and audio kept playing.
test("the playback dialog renders at <body>, outside responsive launch layouts", async () => {
  const source = await readFile(new URL("../app/watch/playback-launcher.tsx", import.meta.url), "utf8");
  assert.match(source, /import \{ createPortal, flushSync \} from "react-dom";/);
  assert.match(source, /createPortal\(<dialog ref=\{dialog\}[\s\S]*?<\/dialog>, document\.body\)/);
  const carousel = await readFile(new URL("../app/mobile-featured.module.css", import.meta.url), "utf8");
  assert.match(carousel, /^\.carousel\{display:none\}/, "if the carousel stops hiding, this guard can be revisited");
});
