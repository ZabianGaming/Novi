import assert from "node:assert/strict";
import {test} from "node:test";
import {requestGuard} from "../modules/security/request-policy.ts";

test("API mutations reject hostile origins and mismatched explicit hosts",()=>{
  const hostile=requestGuard(new Request("https://novi.example/api/v1/library/retention",{method:"PUT",headers:{host:"novi.example",origin:"https://evil.example"}}));assert.equal(hostile?.status,403);
  const poisoned=requestGuard(new Request("https://novi.example/api/v1/system/ping?nonce=abcdefgh",{headers:{host:"evil.example"}}));assert.equal(poisoned?.status,400);
  const safe=requestGuard(new Request("https://novi.example/api/v1/library/retention",{method:"PUT",headers:{host:"novi.example",origin:"https://novi.example"}}));assert.equal(safe,null);
});
