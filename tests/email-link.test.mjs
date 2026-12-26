import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { emailLinkCallback } from "../modules/accounts/email-link.ts";

const session = (type) => `#access_token=a.b.c&expires_in=3600&refresh_token=r1&token_type=bearer&type=${type}`;

test("dashboard invitation and recovery links continue to password setup", () => {
  for (const type of ["invite", "recovery"]) for (const page of ["/", "/login?returnTo=%2F"]) {
    assert.equal(emailLinkCallback(`https://novi.stream${page}${session(type)}`), `/auth/callback?next=%2Faccount%2Fsetup${session(type)}`);
  }
});

test("expired email links reach the page that explains the error", () => {
  const hash = "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
  assert.equal(emailLinkCallback(`https://novi.stream/login?returnTo=%2F${hash}`), `/auth/callback?next=%2Faccount%2Fsetup${hash}`);
});

test("the callback itself and unrelated fragments are left alone", () => {
  for (const address of [`/auth/callback?next=%2Faccount%2Fsetup${session("invite")}`, "/", "/login?returnTo=%2Ftv%2Fconnect#tv-code=ABCD-2345", "/?tab=movie#trending", "/#access_token=a&type=invite", `/${session("magiclink")}`]) {
    assert.equal(emailLinkCallback(`https://novi.stream${address}`), null, address);
  }
});

test("every page handles email links", async () => {
  assert.match(await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"), /<EmailLinkRedirect \/>/);
});
