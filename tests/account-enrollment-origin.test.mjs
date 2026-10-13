import assert from "node:assert/strict";
import { after, test } from "node:test";
import { publicRequestOrigin, validEnrollmentOrigin } from "../modules/accounts/request-origin.ts";

const originalPublicUrl = process.env.NOVI_PUBLIC_URL;
after(() => {
  if (originalPublicUrl === undefined) delete process.env.NOVI_PUBLIC_URL;
  else process.env.NOVI_PUBLIC_URL = originalPublicUrl;
});

test("accepts the public server origin supplied by a reverse proxy", () => {
  process.env.NOVI_PUBLIC_URL = "http://192.168.0.228:3000";
  const request = new Request("http://127.0.0.1:3000/api/v1/auth/enroll", { headers: { host: "novi.matt-flix.win", "x-forwarded-host": "novi.matt-flix.win", "x-forwarded-proto": "https" } });
  assert.equal(validEnrollmentOrigin("https://novi.matt-flix.win/join", request), "https://novi.matt-flix.win");
  assert.equal(publicRequestOrigin(request), "https://novi.matt-flix.win");
});

test("rejects an unrelated enrollment origin", () => {
  const request = new Request("https://novi.matt-flix.win/api/v1/auth/enroll");
  assert.equal(validEnrollmentOrigin("https://example.com", request), null);
});

test("invitation callbacks prefer the active request host over a LAN setting", () => {
  process.env.NOVI_PUBLIC_URL = "http://192.168.0.228:3000";
  const request = new Request("http://127.0.0.1:3000/api/v1/auth/invitations", { headers: { host: "novi.matt-flix.win", "x-forwarded-proto": "https" } });
  assert.equal(publicRequestOrigin(request), "https://novi.matt-flix.win");
});

test("the invitation API and UI allow administrator roles", async () => {
  const route = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../app/api/v1/auth/invitations/route.ts", import.meta.url), "utf8"));
  const usersRoute = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../app/api/v1/auth/users/route.ts", import.meta.url), "utf8"));
  const ui = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../app/settings/invite-settings.tsx", import.meta.url), "utf8"));
  assert.match(route, /isAdmin\(actor\)/);
  assert.match(usersRoute, /GET\(\)[\s\S]*isAdmin\(actor\)/);
  assert.match(usersRoute, /PATCH\(request: Request\)[\s\S]*actor\.role !== "owner"/);
  assert.match(ui, /user\.role === "admin"/);
  assert.match(ui, /admin \? <form\b[^>]*onSubmit=\{invite\}/);
});

test("account setup refuses Supabase links that fall back to a local Site URL", async () => {
  const enrollment = await import("node:fs/promises").then((fs) => fs.readFile(new URL("../modules/accounts/enrollment.ts", import.meta.url), "utf8"));
  assert.match(enrollment, /supabase_redirect_misconfigured/);
  assert.match(enrollment, /actionRedirect\(generated\.data\.properties\.action_link\)/);
  assert.match(enrollment, /Authentication URL Configuration/);
});
