import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Exercise the real browser acquisition flow with only account lookup and time stubbed.
const source = (await readFile(new URL("../app/acquisition-client.ts", import.meta.url), "utf8"))
  .replace('import { getActiveAccount } from "@/modules/accounts/client";', 'const getActiveAccount = () => ({ id: "fixture-user" });');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { acquireWatch } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

test("a deleted preparing torrent is reacquired and repeated disappearance is bounded", async () => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout;
  const title = { tvdbId: 1, mediaType: "series", name: "Example", year: "2020", runtimeMinutes: 60 };
  const target = { kind: "episode", seasonNumber: 1, episodeNumber: 2 };
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 0; };
  try {
    const requests = [];
    globalThis.fetch = async (url, options) => {
      if (!options?.body) return Response.json({ state: "missing" });
      const body = JSON.parse(options.body); requests.push(body);
      return Response.json(body.phase === "local" ? { state: "missing" } : body.phase === "torbox" ? { state: "preparing", jobId: "deleted" } : { state: "ready", streamHref: "/watch/99/1" });
    };
    assert.equal(await acquireWatch(title, target, () => {}), "/watch/99/1");
    assert.deepEqual(requests.map(item => item.phase), ["local", "torbox", "acquire"]);
    assert.equal(requests[2].episode, 2); assert.equal(requests[2].runtimeMinutes, 60);
    let acquisitions = 0;
    globalThis.fetch = async (url, options) => {
      if (!options?.body) return Response.json({ state: "missing" });
      const { phase } = JSON.parse(options.body);
      if (phase === "acquire") acquisitions++;
      return Response.json(phase === "local" ? { state: "missing" } : { state: "preparing", jobId: "deleted" });
    };
    await assert.rejects(acquireWatch(title, target, () => {}), /keeps disappearing/);
    assert.equal(acquisitions, 2);
  } finally { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; }
});
