import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { fingerprintAudio, matchIntroAudio } from "../Curator/intro-fingerprint.mjs";

function audio(seconds, seed, level = 1) {
  const samples = new Int16Array(seconds * 8000);
  let state = seed;
  let tone = 100;
  for (let n = 0; n < samples.length; n++) {
    if (n % 1750 === 0) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      tone = 100 + state % 1700;
    }
    samples[n] = level * (12000 * Math.sin(n * tone * Math.PI / 4000) + 4000 * Math.sin(n * tone * Math.PI / 2000));
  }
  return samples;
}

function combine(...parts) {
  return Int16Array.from(parts.flatMap(part => [...part]));
}

test("finds a shifted theme at different volume and rejects silence, another track and repeated occurrences", () => {
  const reference = fingerprintAudio(audio(16, 20));
  const cut = audio(16, 20, 0.7);
  const coldOpen = audio(7, 13);
  assert.equal(matchIntroAudio(reference, fingerprintAudio(combine(coldOpen, cut, audio(7, 90)))), 7);
  assert.equal(matchIntroAudio(reference, fingerprintAudio(audio(32, 51))), null);
  assert.equal(matchIntroAudio(reference, fingerprintAudio(combine(coldOpen, cut, coldOpen, cut))), null);
  const silence = fingerprintAudio(new Int16Array(8000 * 17));
  assert.equal(matchIntroAudio(silence, silence), null);
});

test("audio-verified intro storage distinguishes server, account and timeline and rejects unbounded markers", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
    const migration = readFileSync(new URL("../supabase/migrations/202611280001_fingerprinted_intro_markers.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    await db.exec("set role service_role");
    const account = "a".repeat(64);
    const save = (server, scope, timeline, end = 80) => db.query("insert into novi_fingerprinted_intro_markers values ($1,$2,'item_series_tvdb_42_s2_e4','source_torbox_1_0',$3,5,$4,3100)", [server, scope, timeline, end]);
    await save("preview", account, "original");
    await save("production", account, "original");
    await save("preview", account, "torbox-provider");
    await save("preview", "b".repeat(64), "original");
    await assert.rejects(save("dev", account, "original", 500), /check constraint/);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(db.query("select * from novi_fingerprinted_intro_markers"), /permission denied/);
  } finally {
    await db.close();
  }
});
