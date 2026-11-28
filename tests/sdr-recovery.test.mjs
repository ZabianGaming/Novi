import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { PlaybackSessionRequestError } from "../app/watch/session-request.ts";

let source = await readFile(new URL("../app/watch/sdr-recovery.ts", import.meta.url), "utf8");
source = source.replace('import { acquireWatch, type RequestTarget } from "../acquisition-client";', 'const acquireWatch = (...args) => globalThis.__sdrAcquire(...args);');
source = source.replace('"../../modules/playback/href.ts"', JSON.stringify(new URL("../modules/playback/href.ts", import.meta.url).href));
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { findSdrPlayback, findCompatibleDirectPlayback } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

const context = { tvdbId: 91, mediaType: "series", name: "Example", year: "2020", seasonNumber: 2, episodeNumber: 3, episodeTvdbId: 123, episodeName: "Third", imdbId: "tt1234567", isAnime: true, absoluteEpisode: 27 };
test("only HDR incompatibility reasons trigger an SDR replacement, not unrelated 409 errors", () => {
  for (const code of ["hdr-conversion-unavailable", "dynamic-range-incompatible"]) assert.equal(new PlaybackSessionRequestError(409, "HDR", [{ code }]).needsSdrReplacement, true);
  for (const code of ["subtitle-burn-in-unavailable", "source-unavailable"]) assert.equal(new PlaybackSessionRequestError(409, "Unavailable", [{ code }]).needsSdrReplacement, false);
  assert.equal(new PlaybackSessionRequestError(503, "Temporary", [{ code: "hdr-conversion-unavailable" }]).needsSdrReplacement, false);
});

test("SDR recovery keeps episode identity, excludes the failed HDR file and resolves a new pinned source", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  let acquisition, resolvedHref;
  try {
    globalThis.__sdrAcquire = async (...args) => { acquisition = args; return "/watch/55/2?delivery=hls"; };
    globalThis.fetch = async (_url, options) => { resolvedHref = JSON.parse(options.body).href; return Response.json({ sourceId: "source_torbox_55_2", canonicalItemId: "item_series_tvdb_91_s2_e3", torrentId: "55", fileId: "2", context }); };
    const result = await findSdrPlayback(context, "source_torbox_44_1", 3600, () => {}, new AbortController().signal);
    assert.equal(acquisition[0].runtimeMinutes, 60); assert.equal(acquisition[0].imdbId, context.imdbId); assert.equal(acquisition[0].isAnime, true);
    assert.deepEqual(acquisition[1], { kind: "episode", seasonNumber: 2, episodeNumber: 3, episodeTvdbId: 123, episodeName: "Third", absoluteNumber: 27 });
    assert.deepEqual(acquisition[4], { retryReason: "hdr-recovery", previousJobId: "44", preferSdr: true, preferCompatible: true, excludedSources: ["/watch/44/1"] });
    const url = new URL(resolvedHref, "https://novi.test");
    assert.equal(url.searchParams.get("episode"), "3"); assert.equal(url.searchParams.get("tvdbId"), "91"); assert.equal(url.searchParams.get("absoluteEpisode"), "27"); assert.equal(url.searchParams.get("isAnime"), "1");
    assert.equal(result.sourceId, "source_torbox_55_2"); assert.equal(result.href, resolvedHref);
  } finally { globalThis.fetch = originalFetch; globalThis.__sdrAcquire = originalAcquire; }
});

test("a cancelled SDR acquisition never resolves or starts its eventual result", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  const controller = new AbortController(); let resolved = false;
  try {
    globalThis.__sdrAcquire = async () => { controller.abort(); return "/watch/55/2"; };
    globalThis.fetch = async () => { resolved = true; return Response.json({}); };
    await assert.rejects(findSdrPlayback(context, "source_torbox_44_1", 3600, () => {}, controller.signal), { name: "AbortError" });
    assert.equal(resolved, false);
  } finally { globalThis.fetch = originalFetch; globalThis.__sdrAcquire = originalAcquire; }
});

test("recovery rejects the same failed source and a result for the wrong episode", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  try {
    globalThis.__sdrAcquire = async () => "/watch/55/2";
    for (const delivery of [
      { sourceId: "source_torbox_44_1", canonicalItemId: "item_series_tvdb_91_s2_e3" },
      { sourceId: "source_torbox_55_2", canonicalItemId: "item_series_tvdb_91_s2_e4" }
    ]) {
      globalThis.fetch = async () => Response.json(delivery);
      await assert.rejects(findSdrPlayback(context, "source_torbox_44_1", 3600, () => {}, new AbortController().signal), /different SDR copy/);
    }
  } finally { globalThis.fetch = originalFetch; globalThis.__sdrAcquire = originalAcquire; }
});


test("local HDR exclusion uses the asset ID while pinning the resolver's media-file source ID", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  let options;
  try {
    globalThis.__sdrAcquire = async (...args) => { options = args[4]; return "/watch/local/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"; };
    globalThis.fetch = async () => Response.json({ sourceId: "source_local_new_media_file", canonicalItemId: "item_series_tvdb_91_s2_e3", assetId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb" });
    const result = await findSdrPlayback(context, "source_local_old_media_file", 3600, () => {}, new AbortController().signal, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    assert.deepEqual(options.excludedSources, ["/watch/local/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]);
    assert.equal(result.sourceId, "source_local_new_media_file");
    assert.equal(result.assetId, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
  } finally { globalThis.fetch = originalFetch; globalThis.__sdrAcquire = originalAcquire; }
});


test("direct replacement excludes the failed copy, keeps episode and timestamp, and removes proxy delivery", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  let options, resolvedHref;
  try {
    globalThis.__sdrAcquire = async (...args) => { options = args[4]; return "/watch/55/2?delivery=hls"; };
    globalThis.fetch = async (path, init) => {
      assert.equal(path,"/api/v1/playback/resolve"); resolvedHref=JSON.parse(init.body).href;
      return Response.json({ sourceId:"source_torbox_55_2", canonicalItemId:"item_series_tvdb_91_s2_e3", torrentId:"55", fileId:"2", preferCompatibleDelivery:true });
    };
    const result = await findCompatibleDirectPlayback(context,"source_torbox_44_1",3600,()=>{},new AbortController().signal,125.5);
    assert.deepEqual(options,{retryReason:"direct-recovery",previousJobId:"44",resume:false,directOnly:true,preferCompatible:true,excludedSources:["/watch/44/1"]});
    assert.equal(new URL(resolvedHref,"https://novi.test").searchParams.has("delivery"),false);
    const url=new URL(result.href,"https://novi.test");
    assert.equal(url.searchParams.get("resumePosition"),"125.5"); assert.equal(url.searchParams.get("resumeSource"),"1");
    assert.equal(url.searchParams.get("episode"),"3"); assert.equal(result.resumePositionSeconds,125.5); assert.equal(result.preferCompatibleDelivery,false);
  } finally { globalThis.fetch=originalFetch; globalThis.__sdrAcquire=originalAcquire; }
});

test("successive direct replacements retain prior exclusions and refuse to revisit failed files", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  try {
    globalThis.__sdrAcquire = async (...args) => {
      assert.deepEqual(args[4].excludedSources, ["/watch/11/0", "/watch/44/1"]);
      return "/watch/11/0";
    };
    globalThis.fetch = async () => assert.fail("a failed file must not be resolved again");
    await assert.rejects(findCompatibleDirectPlayback(context, "source_torbox_44_1", 3600, () => {}, new AbortController().signal, 125, ["/watch/11/0"]), /previously failed/);
  } finally { globalThis.fetch = originalFetch; globalThis.__sdrAcquire = originalAcquire; }
});

test("manual version replacement records rejection, respects format opt-out and preserves the exact offset", async () => {
  const originalFetch = globalThis.fetch, originalAcquire = globalThis.__sdrAcquire;
  let options;
  try {
    globalThis.__sdrAcquire = async (...args) => { options = args[4]; return "/watch/66/1"; };
    globalThis.fetch = async () => Response.json({ sourceId:"source_torbox_66_1", canonicalItemId:"item_series_tvdb_91_s2_e3" });
    const result = await findCompatibleDirectPlayback(context,"source_torbox_44_1",3600,()=>{},new AbortController().signal,567.25,[],true);
    assert.equal(options.rejectSource,"source_torbox_44_1");
    assert.equal(options.retryReason,"version-switch");
    assert.equal(options.preferCompatible,false);
    assert.equal(options.resume,false);
    assert.equal(result.resumePositionSeconds,567.25);
    assert.equal(new URL(result.href,"https://novi.test").searchParams.get("resumePosition"),"567.25");
  } finally { globalThis.fetch=originalFetch; globalThis.__sdrAcquire=originalAcquire; }
});

test("direct replacement rejects local routes, external addresses, wrong episodes and the failed file", async () => {
  const originalFetch=globalThis.fetch, originalAcquire=globalThis.__sdrAcquire;
  try {
    for (const href of ["/watch/local/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","https://external.test/watch/55/2"]) {
      globalThis.__sdrAcquire=async()=>href;
      globalThis.fetch=async()=>assert.fail("invalid direct choice must not resolve");
      await assert.rejects(findCompatibleDirectPlayback(context,"source_torbox_44_1",3600,()=>{},new AbortController().signal,125));
    }
    globalThis.__sdrAcquire=async()=>"/watch/55/2";
    for (const payload of [{sourceId:"source_torbox_44_1",canonicalItemId:"item_series_tvdb_91_s2_e3"},{sourceId:"source_torbox_55_2",canonicalItemId:"item_series_tvdb_91_s2_e4"}]) {
      globalThis.fetch=async()=>Response.json(payload);
      await assert.rejects(findCompatibleDirectPlayback(context,"source_torbox_44_1",3600,()=>{},new AbortController().signal,125));
    }
  } finally { globalThis.fetch=originalFetch;globalThis.__sdrAcquire=originalAcquire; }
});


test("only a structured direct incompatibility starts automatic copy recovery", () => {
  assert.equal(new PlaybackSessionRequestError(409,"Unsupported",[],"https://novi.local/problems/direct_source_incompatible").needsDirectReplacement,true);
  for (const [status,type] of [[401,"authentication_required"],[403,"device_not_registered"],[409,"source_unavailable"],[409,"torbox_direct_credential_required"],[503,"torbox_stream_temporarily_unavailable"]]) {
    assert.equal(new PlaybackSessionRequestError(status,"Error",[],`https://novi.local/problems/${type}`).needsDirectReplacement,false);
  }
  assert.equal(new PlaybackSessionRequestError(503,"Error",[],"https://novi.local/problems/direct_source_incompatible").needsDirectReplacement,false);
});
