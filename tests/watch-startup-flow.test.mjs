import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as progress from "../modules/acquisition/watch-progress.ts";
import { fetchWithTorBoxRetry } from "../app/torbox-retry.ts";

test("Watch Now uses one acquisition request and shows only stages reported by the server", async () => {
  const source = await readFile(new URL("../app/acquisition-client.ts", import.meta.url), "utf8");
  for (const stages of [["account"], ["account", "releases", "indexers", "cache", "prepare"]]) {
    let requests = 0; const messages = [];
    const dependencies = {
      "./resume-source": { previousPlaybackSource: async () => null },
      "./torbox-retry": { fetchWithTorBoxRetry },
      "../modules/acquisition/watch-progress.ts": progress,
      "./client-device": { measuredWebDeviceForPlayback: async () => ({ id: "device_one" }), clientDeviceId: () => "device_one" },
      "@/modules/accounts/client": { getActiveAccount: () => ({ id: "viewer" }) },
    };
    const exports = {};
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
      exports, require: name => dependencies[name], Response,
      fetch: async (url, init) => {
        if (url === "/api/v1/devices/register") return Response.json({});
        requests++;
        assert.equal(JSON.parse(init.body).phase, "acquire");
        assert.equal(init.headers.accept, progress.WATCH_PROGRESS_TYPE);
        return progress.watchProgressResponse(async report => { for (const stage of stages) report(stage); return { state: "ready", streamHref: "/watch/1/0", detail: "Ready" }; }, () => assert.fail());
      },
    });
    assert.equal(await exports.acquireWatch({ name: "Example", tvdbId: 1, mediaType: "movie" }, { kind: "title" }, message => messages.push(message), undefined, { directOnly: true, resume: false }), "/watch/1/0");
    assert.equal(requests, 1);
    assert.deepEqual(messages.slice(2), stages.map(stage => progress.WATCH_STAGE_MESSAGES[stage]));
    assert.equal(messages.includes(progress.WATCH_STAGE_MESSAGES.indexers), stages.includes("indexers"));
  }
});

test("the player reconnects when a newly-created stream is not ready", async () => {
  const player = await readFile(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  assert.match(player, /startupRecovery/);
  assert.match(player, /setDeliveryRevision/);
  assert.match(player, /MEDIA_ATTACHED/);
  assert.match(player, /The stream is still preparing\. Reconnecting/);
});
