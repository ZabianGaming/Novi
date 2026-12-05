import assert from "node:assert/strict";
import {test} from "node:test";
import {requestGuard} from "../modules/security/request-policy.ts";

test("API mutations reject hostile origins and mismatched explicit hosts",()=>{
  const hostile=requestGuard(new Request("https://novi.example/api/v1/library/retention",{method:"PUT",headers:{host:"novi.example",origin:"https://evil.example"}}));assert.equal(hostile?.status,403);
  const poisoned=requestGuard(new Request("https://novi.example/api/v1/system/ping?nonce=abcdefgh",{headers:{host:"evil.example"}}));assert.equal(poisoned?.status,400);
  const safe=requestGuard(new Request("https://novi.example/api/v1/library/retention",{method:"PUT",headers:{host:"novi.example",origin:"https://novi.example"}}));assert.equal(safe,null);
});

test("hosted Workers keep request limits even when a test-auth flag was supplied", () => {
  const mode = process.env.NOVI_DEPLOYMENT_ENVIRONMENT, flag = process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  Object.assign(process.env, { NOVI_DEPLOYMENT_ENVIRONMENT: "preview", NOVI_AUTH_DISABLED_FOR_TESTS: "1" });
  try {
    const request = () => new Request("https://novi.example/api/v1/auth/limit-fixture", { headers: { host: "novi.example", "cf-connecting-ip": "192.0.2.213" } });
    for (let i = 0; i < 20; i++) assert.equal(requestGuard(request()), null);
    assert.equal(requestGuard(request()).status, 429);
  } finally {
    if (mode === undefined) delete process.env.NOVI_DEPLOYMENT_ENVIRONMENT; else process.env.NOVI_DEPLOYMENT_ENVIRONMENT = mode;
    if (flag === undefined) delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; else process.env.NOVI_AUTH_DISABLED_FOR_TESTS = flag;
  }
});
