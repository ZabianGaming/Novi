import assert from "node:assert/strict";
import test from "node:test";
import { completeNoviSignIn, NoviSignInError } from "../modules/accounts/complete-sign-in.ts";

test("sign-in refreshes granted claims and leaves existing sessions alone", async () => {
  const original = globalThis.fetch;
  try {
    for (const refreshRequired of [false, true]) {
      let refreshed = 0;
      globalThis.fetch = async (url, options) => {
        assert.equal(url, "/api/v1/auth/access"); assert.equal(options.method, "POST"); assert.equal(options.cache, "no-store");
        return Response.json({ refreshRequired });
      };
      await completeNoviSignIn({ auth: { refreshSession: async () => { refreshed++; return { error: null }; } } });
      assert.equal(refreshed, refreshRequired ? 1 : 0);
    }
  } finally { globalThis.fetch = original; }
});

test("access and refresh errors prevent sign-in completion", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ detail: "Access denied" }, { status: 403 });
    let refreshed = false;
    await assert.rejects(completeNoviSignIn({ auth: { refreshSession: async () => { refreshed = true; } } }), error=>error instanceof NoviSignInError && error.status===403 && error.message==='Access denied');
    assert.equal(refreshed, false);
    globalThis.fetch = async () => Response.json({ refreshRequired: true });
    await assert.rejects(completeNoviSignIn({ auth: { refreshSession: async () => ({ error: new Error("offline") }) } }), /session could not refresh/);
  } finally { globalThis.fetch = original; }
});
