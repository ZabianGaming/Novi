import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as problem from "../modules/http/problem.ts";
import { fileEditionMatches } from "../modules/acquisition/saved-media-types.ts";
import { movieEditionChoices, REVIEWED_MOVIE_EDITIONS } from "../modules/acquisition/movie-editions.ts";
function compile(path, dependencies, globals = {}, extra = "") {
 const context = { exports: {}, Response, URLSearchParams, ...globals, require: name => name === "@/modules/http/problem" ? problem : dependencies[name] ?? {} };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8") + extra, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 return context.exports;
}
test("movie edition input is explicit and cannot be mixed with an exact file or a TV request", async () => {
 const route = compile("../app/api/v1/acquisition/watch/route.ts", {}, {}, "\nexport { acquisitionInput };");
 const body = { tvdbId: 1, mediaType: "movie", title: "Film", query: "Film 2020" };
 const parse = input => route.acquisitionInput(new Request("https://novi.test/api", { method: "POST", body: JSON.stringify({ ...body, ...input }) }));
 assert.equal((await parse({ edition: "extended" })).edition, "extended");
 for (const input of [{ edition: "unknown" }, { edition: "4k" }, { edition: 1 }, { edition: "extended", mediaType: "series" }, { edition: "extended", savedVersionId: "11111111-1111-1111-1111-111111111111" }]) assert.equal((await parse(input)).status, 400);
});
test("edition choice skips another cut's resume and survives submission and polling", async () => {
 const calls = [];
 const fetcher = async (url, init = {}) => {
  calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
  return Response.json(String(url).includes("register") ? {} : init.method === "POST" ? { state: "preparing", jobId: "9" } : { state: "ready", streamHref: "/watch/9/0" });
 };
 const api = compile("../app/acquisition-client.ts", {
  "./resume-source": { previousPlaybackSource: () => assert.fail("edition selection must not resume a different cut") },
  "./torbox-retry": { fetchWithTorBoxRetry: (url, init) => fetcher(url, init) },
  "./browser-timers.ts": { abortableDelay: async () => {} },
  "./client-device": { measuredWebDeviceForPlayback: async () => ({ id: "device" }), clientDeviceId: () => "device" },
  "@/modules/accounts/client": { getActiveAccount: () => ({ id: "viewer" }) },
 }, { fetch: fetcher });
 assert.equal(await api.acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Film", year: "2020" }, { kind: "title" }, () => {}, undefined, { edition: "extended" }), "/watch/9/0");
 assert.equal(calls.find(call => call.body?.phase === "acquire").body.edition, "extended");
 assert.equal(new URL(calls.find(call => call.url.includes("?title=")).url, "https://novi.test").searchParams.get("edition"), "extended");
});
test("file cut labels override pack hints and generic names inherit the release cut", () => {
 assert.equal(fileEditionMatches("video.mp4", "Film.Extended.1080p", "theatrical"), false);
 assert.equal(fileEditionMatches("Film.Theatrical.mp4", "Film.Extended.And.Theatrical.Pack", "theatrical"), true);
 assert.equal(fileEditionMatches("video.mp4", "Film.Extended.1080p", "extended"), true);
});

test("edition choices combine exact reviewed identities, saved cuts and preferences without inventing cuts", () => {
 assert.equal(Object.keys(REVIEWED_MOVIE_EDITIONS).length, 6);
 for (const id of Object.keys(REVIEWED_MOVIE_EDITIONS)) assert.deepEqual(movieEditionChoices(id, []), ["theatrical", "extended"]);
 for (const id of [undefined, null, "tt0000000", "The Hobbit", "__proto__"]) assert.deepEqual(movieEditionChoices(id, []), ["theatrical"]);
 assert.deepEqual(movieEditionChoices("tt0120737", ["extended", "directors-cut", "unknown", "extended"], "unrated"), ["theatrical", "extended", "directors-cut", "unrated"]);
 assert.deepEqual(movieEditionChoices(null, [], "extended"), ["theatrical", "extended"]);
});
