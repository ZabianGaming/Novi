import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { TvPairingService } from "../modules/accounts/tv-pairing.ts";
import { TvPairingExchange } from "../modules/accounts/tv-pairing-exchange.ts";

const ID = "1".repeat(32);
const DEVICE = "2".repeat(64);
const BROWSER = "3".repeat(64);
const OTHER_BROWSER = "4".repeat(64);
const CLAIM = "5".repeat(64);
const OTHER_CLAIM = "6".repeat(64);

async function setup() {
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611050001_tv_pairing.sql", "202611050002_tv_pairing_exchange.sql"]) {
    const sql = await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
    await pg.exec(sql);
    await pg.exec(sql); // Manual SQL retries must be idempotent.
  }
  return pg;
}

async function createPairing(pg, { id = ID, target = "ipk", state = "approved", userId = "user-1", expiresAt = null } = {}) {
  await pg.query(
    `insert into public.novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,state,approved_user_id,expires_at)
     values('server-1',$1,repeat(left($1,1),64),$2,$3,'Living room',$4,$5,coalesce($6,clock_timestamp()+interval '5 minutes'))`,
    [id, DEVICE, target, state, state === "approved" ? userId : null, expiresAt]
  );
}

async function exchange(pg, operation, { id = ID, target = "ipk", browserHash = null, claimHash = null, ciphertext = null } = {}) {
  await pg.exec("set role service_role");
  try {
    return (await pg.query(
      `select public.novi_tv_pairing_exchange(
        p_server_id=>'server-1',p_operation=>$1,p_id=>$2,p_device_hash=>$3,p_target=>$4,
        p_browser_hash=>$5,p_claim_hash=>$6,p_ciphertext=>$7
      ) as result`,
      [operation, id, DEVICE, target, browserHash, claimHash, ciphertext]
    )).rows[0].result;
  } finally {
    await pg.exec("reset role");
  }
}

test("TV pairing exchange fences claims and never reissues a stored grant", async () => {
  const pg = await setup();
  try {
    await createPairing(pg);
    assert.deepEqual(await exchange(pg, "claim", { claimHash: CLAIM }), { state: "claimed", userId: "user-1" });
    assert.deepEqual(await exchange(pg, "claim", { claimHash: CLAIM }), { state: "busy", retryAfterSeconds: 5 });
    assert.deepEqual(await exchange(pg, "publish", { claimHash: OTHER_CLAIM, ciphertext: "encrypted-otp" }), { state: "unavailable" });
    assert.deepEqual(await exchange(pg, "publish", { claimHash: CLAIM, ciphertext: "encrypted-otp" }), { state: "ready", userId: "user-1", ciphertext: "encrypted-otp" });
    // A retry can read the original ciphertext, but cannot replace it.
    assert.deepEqual(await exchange(pg, "publish", { claimHash: CLAIM, ciphertext: "replacement" }), { state: "ready", userId: "user-1", ciphertext: "encrypted-otp" });
    assert.deepEqual(await exchange(pg, "claim", { claimHash: OTHER_CLAIM }), { state: "ready", userId: "user-1", ciphertext: "encrypted-otp" });

    // The phase-one status RPC deliberately cannot disclose the encrypted grant.
    await pg.exec("set role service_role");
    const status = (await pg.query("select public.novi_tv_pairing('server-1','status',$1,null,$2,null,null,null,null) as result", [ID, DEVICE])).rows[0].result;
    await pg.exec("reset role");
    assert.equal(status.state, "ready"); assert.equal("ciphertext" in status, false); assert.equal("userId" in status, false);

    assert.deepEqual(await exchange(pg, "ack"), { state: "completed", userId: "user-1" });
    assert.deepEqual(await exchange(pg, "ack"), { state: "completed", userId: "user-1" });
    assert.deepEqual(await exchange(pg, "claim", { claimHash: CLAIM }), { state: "completed", userId: "user-1" });
    const stored = (await pg.query("select grant_ciphertext,claim_hash,approved_user_id from novi_tv_pairings where id=$1", [ID])).rows[0];
    assert.deepEqual(stored, { grant_ciphertext: null, claim_hash: null, approved_user_id: "user-1" });
  } finally { await pg.close(); }
});

test("browser pairing can be bound once and delivers a grant at most once", async () => {
  const pg = await setup();
  try {
    await createPairing(pg, { id: "7".repeat(32), target: "browser", state: "pending", userId: null });
    const browserId = "7".repeat(32);
    assert.deepEqual(await exchange(pg, "bind", { id: browserId, target: "browser", browserHash: BROWSER }), { state: "pending", bound: true });
    assert.deepEqual(await exchange(pg, "bind", { id: browserId, target: "browser", browserHash: BROWSER }), { state: "pending", bound: true });
    assert.deepEqual(await exchange(pg, "bind", { id: browserId, target: "browser", browserHash: OTHER_BROWSER }), { state: "unavailable" });
    // Only the original browser fence can touch the pair after binding.
    assert.deepEqual(await exchange(pg, "claim", { id: browserId, target: "browser", browserHash: OTHER_BROWSER, claimHash: CLAIM }), { state: "unavailable" });
    await pg.query("update novi_tv_pairings set state='approved',approved_user_id='user-2' where id=$1", [browserId]);
    assert.deepEqual(await exchange(pg, "claim", { id: browserId, target: "browser", browserHash: BROWSER, claimHash: CLAIM }), { state: "claimed", userId: "user-2" });
    assert.equal((await exchange(pg, "publish", { id: browserId, target: "browser", browserHash: BROWSER, claimHash: CLAIM, ciphertext: "browser-grant" })).state, "ready");
    assert.deepEqual(await exchange(pg, "verify", { id: browserId, target: "browser", browserHash: BROWSER }), { state: "verify", userId: "user-2", ciphertext: "browser-grant" });
    assert.deepEqual(await exchange(pg, "verify", { id: browserId, target: "browser", browserHash: BROWSER }), { state: "busy", retryAfterSeconds: 5 });
    assert.deepEqual(await exchange(pg, "ack", { id: browserId, target: "browser", browserHash: BROWSER }), { state: "completed", userId: "user-2" });
  } finally { await pg.close(); }
});

test("expired and abandoned claims fail closed without a new grant", async () => {
  const pg = await setup();
  try {
    const staleId = "8".repeat(32);
    await createPairing(pg, { id: staleId });
    assert.equal((await exchange(pg, "claim", { id: staleId, claimHash: CLAIM })).state, "claimed");
    await pg.query("update novi_tv_pairings set exchange_started_at=clock_timestamp()-interval '31 seconds' where id=$1", [staleId]);
    assert.deepEqual(await exchange(pg, "claim", { id: staleId, claimHash: CLAIM }), { state: "failed" });
    assert.deepEqual(await exchange(pg, "claim", { id: staleId, claimHash: OTHER_CLAIM }), { state: "failed" });

    const expiredId = "9".repeat(32);
    await createPairing(pg, { id: expiredId, expiresAt: "2000-01-01T00:00:00.000Z" });
    assert.deepEqual(await exchange(pg, "claim", { id: expiredId, claimHash: CLAIM }), { state: "expired" });
    const expired = (await pg.query("select state,approved_user_id,grant_ciphertext from novi_tv_pairings where id=$1", [expiredId])).rows[0];
    assert.deepEqual(expired, { state: "failed", approved_user_id: null, grant_ciphertext: null });
  } finally { await pg.close(); }
});

test("exchange RPC is service-role only and cancellation cannot interrupt an active exchange", async () => {
  const pg = await setup();
  try {
    await createPairing(pg);
    await pg.exec("set role anon");
    await assert.rejects(pg.query("select public.novi_tv_pairing_exchange('server-1','claim',$1,$2,'ipk',null,$3,null)", [ID, DEVICE, CLAIM]), /permission denied/);
    await pg.exec("reset role");
    assert.equal((await exchange(pg, "claim", { claimHash: CLAIM })).state, "claimed");
    await pg.exec("set role service_role");
    const cancelled = (await pg.query("select public.novi_tv_pairing('server-1','cancel',$1,null,$2,null,null,null,null) as result", [ID, DEVICE])).rows[0].result;
    await pg.exec("reset role");
    assert.deepEqual(cancelled, { state: "unavailable" });
  } finally { await pg.close(); }
});

test("the real exchange service mints once across racing redeems and verifies a browser once", async () => {
  const pg = await setup();
  const serverId = "service-server", pairingSecret = "pairing-test-secret";
  const deviceSecret = "d".repeat(43), browserSecret = "b".repeat(43);
  const pairing = new TvPairingService(serverId, pairingSecret, async () => ({ state: "unavailable" }));
  const store = async (parameters) => (await pg.query(
    `select public.novi_tv_pairing_exchange(
      p_server_id=>$1,p_operation=>$2,p_id=>$3,p_device_hash=>$4,p_target=>$5,
      p_browser_hash=>$6,p_claim_hash=>$7,p_ciphertext=>$8
    ) as result`,
    [parameters.p_server_id, parameters.p_operation, parameters.p_id, parameters.p_device_hash, parameters.p_target,
      parameters.p_browser_hash, parameters.p_claim_hash, parameters.p_ciphertext]
  )).rows[0].result;
  try {
    const ipkId = "a".repeat(32);
    await pg.query(
      `insert into novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,state,approved_user_id)
       values($1,$2,repeat('c',64),$3,'ipk','IPK','approved','race-user')`,
      [serverId, ipkId, pairing.hash("device", deviceSecret)]
    );
    let issued = 0;
    const ipkExchange = new TvPairingExchange(serverId, pairing, "x".repeat(32), store,
      async () => {}, async userId => { issued++; return { userId, tokenHash: "t".repeat(43) }; });
    const first = ipkExchange.redeem(ipkId, deviceSecret, "ipk");
    const second = ipkExchange.redeem(ipkId, deviceSecret, "ipk");
    const raced = await Promise.all([first, second]);
    assert.equal(issued, 1);
    assert.equal(raced.filter(result => result.state === "ready").length, 1);
    assert.equal(raced.filter(result => result.state === "busy").length, 1);
    const retried = await ipkExchange.redeem(ipkId, deviceSecret, "ipk");
    assert.equal(retried.state, "ready"); assert.equal(issued, 1);

    const browserId = "b".repeat(32);
    await pg.query(
      `insert into novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,state)
       values($1,$2,repeat('d',64),$3,'browser','Browser','pending')`,
      [serverId, browserId, pairing.hash("device", deviceSecret)]
    );
    let verified = 0, signedIn = null;
    const browserExchange = new TvPairingExchange(serverId, pairing, "x".repeat(32), store,
      async () => {}, async userId => ({ userId, tokenHash: "u".repeat(43) }));
    await browserExchange.bind(browserId, deviceSecret, browserSecret);
    await pg.query("update novi_tv_pairings set state='approved',approved_user_id='browser-user' where server_id=$1 and id=$2", [serverId, browserId]);
    const browser = {
      userId: async () => signedIn,
      verify: async grant => { verified++; signedIn = grant.userId; }
    };
    assert.deepEqual(await browserExchange.redeem(browserId, deviceSecret, "browser", browserSecret, browser), { signedIn: true });
    assert.deepEqual(await browserExchange.redeem(browserId, deviceSecret, "browser", browserSecret, browser), { signedIn: true });
    assert.equal(verified, 1);

    // Lost publication response must never cause issuance of another grant.
    const lostId = "c".repeat(32);
    await pg.query(`insert into novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,state,approved_user_id)
      values($1,$2,repeat('e',64),$3,'ipk','Lost response','approved','race-user')`, [serverId, lostId, pairing.hash("device", deviceSecret)]);
    const lossyStore = async parameters => { const result = await store(parameters); if (parameters.p_operation === 'publish') throw new Error('response lost'); return result; };
    const lost = new TvPairingExchange(serverId, pairing, 'x'.repeat(32), lossyStore, async () => {}, async userId => { issued++; return { userId, tokenHash: 'v'.repeat(43) }; });
    await assert.rejects(lost.redeem(lostId, deviceSecret, 'ipk'), /response lost/);
    await assert.rejects(lost.redeem(lostId, deviceSecret, 'ipk'), error => error.status === 409);
    assert.equal(issued, 2);
    assert.equal((await pg.query('select state from novi_tv_pairings where id=$1', [lostId])).rows[0].state, 'failed');

    const wrongKey = new TvPairingExchange(serverId, pairing, 'z'.repeat(32), store, async () => {}, async () => { throw new Error('must not mint'); });
    await assert.rejects(wrongKey.redeem(ipkId, deviceSecret, 'ipk'), error => error.status === 409);

    // Existing same-account browser sessions close the approval without minting.
    for (const scenario of ['same', 'different', 'verify-failure']) {
      const nextId = ({ same: 'd', different: 'e', 'verify-failure': 'f' }[scenario]).repeat(32);
      await pg.query(`insert into novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,state,approved_user_id,browser_hash)
        values($1,$2,$3,$4,'browser','Existing account','approved','browser-user',$5)`,
      [serverId, nextId, nextId + '0'.repeat(32), pairing.hash('device', deviceSecret), pairing.hash('browser', browserSecret)]);
      let minted = 0;
      const candidate = new TvPairingExchange(serverId, pairing, 'x'.repeat(32), store, async () => {}, async userId => { minted++; return { userId, tokenHash: 'w'.repeat(43) }; });
      const client = { userId: async () => scenario === 'same' ? 'browser-user' : scenario === 'different' ? 'other-user' : null,
        verify: async () => { throw new Error('OTP consumed but response lost'); } };
      if (scenario === 'same') assert.deepEqual(await candidate.redeem(nextId, deviceSecret, 'browser', browserSecret, client), { signedIn: true });
      else await assert.rejects(candidate.redeem(nextId, deviceSecret, 'browser', browserSecret, client), error => error.status === 409);
      assert.equal(minted, scenario === 'verify-failure' ? 1 : 0);
      const row = (await pg.query('select state,grant_ciphertext from novi_tv_pairings where id=$1', [nextId])).rows[0];
      if (scenario !== 'different') assert.deepEqual(row, { state: 'failed', grant_ciphertext: null });
    }
  } finally { await pg.close(); }
});
