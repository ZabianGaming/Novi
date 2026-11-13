import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";

test("retired event feed stops legacy reconnects without polling or requiring event storage", async () => {
  let user = { id: "owner" }, authReads = 0;
  const context = { exports: {}, Response, require: name => { if (name === "@/modules/http/problem") return httpProblem;
    assert.equal(name, "@/modules/accounts/supabase-server", "no event/database/timer dependencies remain");
    return { getNoviUser: async () => { authReads++; return user; } };
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/events/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await context.exports.GET();
    assert.equal(response.status, 204);
    assert.equal(response.body, null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.has("content-type"), false);
  }
  assert.equal(authReads, 3);
  user = null; assert.equal((await context.exports.GET()).status, 401);
});
