import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

// Titles in progress always offer Start over beside Resume, including on phones.
test("title pages keep Start over beside Resume on mobile and desktop", async () => {
  const mobile = await readFile(new URL("../app/title/mobile-details.module.css", import.meta.url), "utf8");
  assert.doesNotMatch(mobile, /\.hero :global\(\[data-restart\]\)\{display:none\}/);
  assert.match(mobile, /:has\(>:global\(\[data-restart\]\)\)>\*\{flex:1 1 0/);
  const actions = await readFile(new URL("../app/title-actions.tsx", import.meta.url), "utf8");
  assert.match(actions, /watchLabel\.startsWith\("Resume"\) \? <button data-novi-action="auxiliary" data-restart[^\n]*?><RestartIcon \/>Start over<\/button>/);
});
