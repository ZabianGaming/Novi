import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { Miniflare, createFetchMock } from "miniflare";

test("signup policy fetch works in Workerd and refuses redirects/provider errors", async () => {
  const source = await readFile(new URL("../modules/accounts/supabase-auth-settings.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const mock = createFetchMock(); mock.disableNetConnect();
  const provider = mock.get("https://fixture.supabase.co");
  provider.intercept({ path: "/auth/v1/settings", headers: { apikey: "fixture-key", "cache-control": "no-cache" } }).reply(200, { disable_signup: true }, { headers: { "content-type": "application/json" } });
  provider.intercept({ path: "/auth/v1/settings" }).reply(302, "", { headers: { location: "https://untrusted.example/settings" } });
  provider.intercept({ path: "/auth/v1/settings" }).reply(503, "Unavailable");
  const runtime = new Miniflare({ modules: true, fetchMock: mock, script: `${compiled}\nexport default {async fetch(){try {return Response.json(await fetchSupabaseAuthSettings("https://fixture.supabase.co", "fixture-key"));}catch{return Response.json({failed:true},{status:503});}}}` });
  try {
    const response = await runtime.dispatchFetch("http://localhost");
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), { disable_signup: true });
    assert.equal((await runtime.dispatchFetch("http://localhost")).status, 503);
    assert.equal((await runtime.dispatchFetch("http://localhost")).status, 503);
    mock.assertNoPendingInterceptors();
  } finally { await runtime.dispose(); await mock.close(); }
});
