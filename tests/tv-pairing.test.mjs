import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { TvPairingService } from "../modules/accounts/tv-pairing.ts";
import { handleTvPairing } from "../modules/accounts/tv-pairing-http.ts";
import { requestGuard } from "../modules/security/request-policy.ts";

test("pairing migration and service enforce scope, expiry, atomic approval and persisted limits", async t => {
  const pg = freshPGlite();
  const migration = await readFile(new URL('../supabase/migrations/202611050001_tv_pairing.sql', import.meta.url), 'utf8');
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await pg.exec(migration);
  await pg.exec(migration);
  const calls = [];
  const store = async parameters => {
    calls.push(parameters);
    const entries = Object.entries(parameters);
    const args = entries.map(([key], index) => `${key}=>$${index + 1}`).join(',');
    await pg.exec('set role service_role');
    return (await pg.query(`select public.novi_tv_pairing(${args}) as value`, entries.map(([, value]) => value))).rows[0].value;
  };
  const ownerQuery = async (sql, args = []) => { await pg.exec('reset role'); return pg.query(sql, args); };
  const service = new TvPairingService('preview', 'private-test-key', store);
  const production = new TvPairingService('production', 'private-test-key', store);
  let pairing;
  try {
    await t.test('separate phone and TV credentials; hashes only in storage', async () => {
      pairing = await service.start('ipk', 'Living room', 'peer-A');
      assert.match(pairing.id, /^[a-f0-9]{32}$/);
      assert.match(pairing.deviceSecret, /^[A-Za-z0-9_-]{43}$/);
      assert.match(pairing.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      assert.equal(pairing.intervalSeconds, 5);
      const stored = JSON.stringify((await ownerQuery('select * from public.novi_tv_pairings')).rows);
      assert.ok(!stored.includes(pairing.deviceSecret) && !stored.includes(pairing.code.replace('-', '')) && !stored.includes('peer-A'));
      assert.ok(new Date(pairing.expiresAt).getTime() - Date.now() <= 300000);
    });
    await t.test('preview/prod, wrong device and invalid code cannot access the record', async () => {
      assert.equal((await production.device('status', pairing.id, pairing.deviceSecret)).state, 'unavailable');
      assert.equal((await service.device('status', pairing.id, 'x'.repeat(43))).state, 'unavailable');
      assert.equal((await production.phone('lookup', pairing.code, 'owner', 'peer-A')).state, 'unavailable');
      await assert.rejects(service.phone('approve', '123', 'owner', 'peer-A'), error => error.status === 400);
    });
    await t.test('status polls are throttled and never consume or reveal approving account', async () => {
      assert.equal((await service.device('status', pairing.id, pairing.deviceSecret)).state, 'pending');
      await assert.rejects(service.device('status', pairing.id, pairing.deviceSecret), error => error.status === 429);
      const approved = await service.phone('approve', pairing.code.toLowerCase(), 'owner-A', 'peer-A');
      assert.equal(approved.state, 'approved');
      assert.ok(!JSON.stringify(approved).includes('owner-A'));
      const repeated = await service.phone('approve', pairing.code, 'owner-B', 'peer-B');
      assert.equal(repeated.state, 'unavailable');
      const row = (await ownerQuery('select approved_user_id,state from public.novi_tv_pairings where id=$1', [pairing.id])).rows[0];
      assert.equal(row.approved_user_id, 'owner-A');
      await ownerQuery("update public.novi_tv_pairings set last_poll_at=clock_timestamp()-interval '6 seconds' where id=$1", [pairing.id]);
      assert.equal((await service.device('status', pairing.id, pairing.deviceSecret)).state, 'approved');
      assert.equal((await ownerQuery('select state from public.novi_tv_pairings where id=$1', [pairing.id])).rows[0].state, 'approved');
    });
    await t.test('expired requests cannot approve and cancellation cannot be reversed', async () => {
      await ownerQuery("update public.novi_tv_pairings set expires_at=clock_timestamp()-interval '1 second' where id=$1", [pairing.id]);
      assert.equal((await service.phone('approve', pairing.code, 'owner-A', 'peer-A')).state, 'expired');
      const cancelled = await service.start('browser', 'Bedroom', 'peer-C');
      await service.phone('approve', cancelled.code, 'owner-A', 'peer-C');
      assert.equal((await service.device('cancel', cancelled.id, cancelled.deviceSecret)).state, 'cancelled');
      assert.equal((await service.phone('approve', cancelled.code, 'owner-A', 'peer-C')).state, 'unavailable');
    });
    await t.test('competing approvals have a single winning account', async () => {
      const competing = await service.start('ipk', 'Shared TV', 'race-peer');
      const results = await Promise.all([
        service.phone('approve', competing.code, 'owner-A', 'race-peer-A'),
        service.phone('approve', competing.code, 'owner-B', 'race-peer-B'),
      ]);
      assert.deepEqual(results.map(result => result.state).sort(), ['approved', 'unavailable']);
      const stored = (await ownerQuery('select approved_user_id from public.novi_tv_pairings where id=$1', [competing.id])).rows[0];
      assert.equal(stored.approved_user_id, results[0].state === 'approved' ? 'owner-A' : 'owner-B');
    });
    await t.test('phone decline cancels pending codes but cannot revoke an approval', async () => {
      const declined = await service.start('browser', 'Declined TV', 'decline-peer');
      assert.equal((await service.phone('decline', declined.code, 'owner-A', 'decline-peer')).state, 'cancelled');
      assert.equal((await service.phone('approve', declined.code, 'owner-A', 'decline-peer')).state, 'unavailable');
      const approved = await service.start('ipk', 'Approved TV', 'decline-peer');
      await service.phone('approve', approved.code, 'owner-A', 'decline-peer');
      assert.equal((await service.phone('decline', approved.code, 'owner-B', 'decline-other-peer')).state, 'unavailable');
    });
    await t.test('creation and failed-code limits persist across service instances', async () => {
      for (let i = 0; i < 5; i++) await service.start('ipk', 'Test', 'limited-peer');
      const second = new TvPairingService('preview', 'private-test-key', store);
      await assert.rejects(second.start('ipk', 'Test', 'limited-peer'), error => error.status === 429);
      for (let i = 0; i < 30; i++) await service.phone('lookup', 'AAAAAAAA', 'owner-A', 'guessing-peer');
      await assert.rejects(second.phone('lookup', 'AAAAAAAA', 'owner-A', 'guessing-peer'), error => error.status === 429);
    });
    await t.test('expired records are cleaned in bounded batches without maintenance', async () => {
      await ownerQuery("update public.novi_tv_pairings set expires_at=clock_timestamp()-interval '16 minutes' where id=$1", [pairing.id]);
      await service.start('ipk', 'Cleanup', 'cleanup-peer');
      assert.equal((await ownerQuery('select count(*)::integer as count from public.novi_tv_pairings where id=$1', [pairing.id])).rows[0].count, 0);
    });
    await t.test('anonymous and signed-in browser SQL roles cannot read rows or call RPC', async () => {
      for (const role of ['anon', 'authenticated']) {
        await pg.exec('reset role; set role ' + role);
        await assert.rejects(pg.query('select * from public.novi_tv_pairings'), /permission denied/);
        await assert.rejects(pg.query("select public.novi_tv_pairing('preview','lookup')"), /permission denied/);
      }
    });
  } finally { await pg.close(); }
});

test("pairing HTTP transport requires consent and normal phone authentication but no TV cookie", async () => {
  let enabled = true, user = { id: 'owner-A' }, storageCalls = [], userCalls = 0;
  const service = new TvPairingService('preview', 'private-test-key', async parameters => {
    storageCalls.push(parameters);
    return { state: parameters.p_operation === 'approve' ? 'approved' : 'pending', expiresAt: new Date(Date.now() + 300000).toISOString() };
  });
  const deps = { enabled: () => enabled, service: () => service, user: async () => { userCalls++; return user; } };
  const call = (operation, body = {}, origin = 'https://novi.test', method = 'POST') => handleTvPairing(new Request('https://novi.test/api/v1/auth/tv-pairing/' + operation, {
    method, headers: { origin, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined,
  }), operation, deps);
  enabled = false;
  assert.equal((await call('capabilities', {}, 'null', 'GET')).status, 200);
  assert.equal((await call('start', { target: 'ipk', label: 'TV' }, 'null')).status, 503);
  assert.equal(storageCalls.length, 0);
  enabled = true;
  assert.equal((await call('approve', {}, 'null')).status, 403);
  assert.equal((await call('approve', {}, 'https://foreign.test')).status, 403);
  assert.equal((await call('start', {}, 'null', 'OPTIONS')).status, 204);
  const start = await call('start', { target: 'ipk', label: 'TV' }, 'null');
  assert.equal(start.status, 201);
  assert.equal(start.headers.get('access-control-allow-origin'), '*');
  assert.equal(start.headers.get('access-control-allow-credentials'), null);
  // Device pairing holds only a device secret, so every TV runtime's origin works: LG "null",
  // Samsung "file://", an app-scheme origin, or none at all.
  for (const origin of ['file://', 'app://tv.example', 'https://foreign.test']) {
    const deviceStart = await call('start', { target: 'ipk', label: 'TV' }, origin);
    assert.equal(deviceStart.status, 201, origin);
    assert.equal(deviceStart.headers.get('access-control-allow-origin'), '*');
    assert.equal(deviceStart.headers.get('access-control-allow-credentials'), null);
    assert.equal((await call('approve', {}, origin)).status, 403, origin);
  }
  assert.match(start.headers.get('cache-control'), /no-store/);
  assert.equal(userCalls, 0);
  const pairing = await start.json();
  assert.ok(pairing.verificationUriComplete.endsWith('#code=' + pairing.code));
  assert.ok(!pairing.verificationUriComplete.includes(pairing.deviceSecret));
  user = null;
  assert.equal((await call('lookup', { code: pairing.code })).status, 401);
  user = { id: 'owner-A' };
  assert.equal((await call('approve', { code: pairing.code, accountId: 'owner-A' })).status, 400);
  assert.equal((await call('approve', { code: pairing.code, accountId: 'owner-B', confirm: true })).status, 409);
  const approved = await call('approve', { code: pairing.code, accountId: 'owner-A', userId: 'owner-B', confirm: true });
  assert.equal(approved.status, 200);
  assert.equal(storageCalls.at(-1).p_user_id, 'owner-A', 'caller cannot choose approving account');
  assert.equal(approved.headers.get('access-control-allow-origin'), null);
  const before = storageCalls.length;
  assert.equal((await call('redeem', { id: pairing.id, deviceSecret: pairing.deviceSecret })).status, 503);
  assert.equal((await call('start', { label: 'x'.repeat(2100) })).status, 413);
  assert.equal((await call('start', {}, 'null', 'GET')).status, 405);
  assert.equal(storageCalls.length, before, 'unconfigured redemption and bad requests never mutate storage');
  const failed = await handleTvPairing(new Request('https://novi.test/api', { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{"target":"ipk","label":"TV"}' }), 'start', {
    ...deps, service() { throw new Error('private-database-value'); },
  });
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes('private-database-value'));
});

test('browser pairing requires same-origin requests before binding or exchanging credentials', async () => {
  let bound = 0, redeemed = 0;
  const service = new TvPairingService('preview', 'private-test-key', async () => ({ state: 'pending', expiresAt: new Date(Date.now() + 300000).toISOString() }));
  const deps = { enabled: () => true, service: () => service, user: async () => null,
    bindBrowser: async () => { bound++; }, exchange: async () => { redeemed++; return { signedIn: true }; } };
  for (const op of ['start', 'redeem', 'ack']) for (const origin of ['null', 'https://foreign.test']) {
    const response = await handleTvPairing(new Request('https://novi.test/api/v1/auth/tv-pairing/' + op,
      { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ target: 'browser', label: 'TV' }) }), op, deps);
    assert.equal(response.status, 403);
  }
  assert.equal(bound + redeemed, 0);
  for (const op of ['start', 'redeem']) {
    const response = await handleTvPairing(new Request('https://novi.test/api/v1/auth/tv-pairing/' + op,
      { method: 'POST', headers: { origin: 'https://novi.test', 'content-type': 'application/json' }, body: JSON.stringify({ target: 'browser', label: 'TV' }) }), op, deps);
    assert.equal(response.status, op === 'start' ? 201 : 200);
  }
  assert.equal(bound, 1); assert.equal(redeemed, 1);
});

test("cross-site policy exception is limited to device-only pairing routes", () => {
  // "null" is LG webOS; "file://" is Samsung Tizen; other TV runtimes may send anything.
  for (const origin of ['null', 'file://', 'https://foreign.test']) for (const operation of ['start', 'status', 'cancel', 'redeem', 'ack', 'approve', 'lookup', 'decline', 'start/other']) {
    const request = new Request('https://novi.test/api/v1/auth/tv-pairing/' + operation, { method: 'POST', headers: { origin, 'sec-fetch-site': 'cross-site' } });
    const result = requestGuard(request);
    assert.equal(result?.status, ['start', 'status', 'cancel', 'redeem', 'ack'].includes(operation) ? undefined : 403);
  }
});
