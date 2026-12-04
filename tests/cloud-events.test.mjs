import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { freshPGlite } from './fixtures/pglite.mjs';
import { cloudEventsEnabled, claimCloudEvent, mutateCloudEvent, EventStorageError } from '../modules/events/cloud-store.ts';
import { D1OutboxRepository, commitWithEvent } from '../modules/events/outbox-repository.ts';
import { bridgeCatalogEvents } from '../modules/media-items/cloud-catalog.ts';
import { dispatchOutbox } from '../modules/events/outbox.ts';
import { clientEvents } from '../modules/events/sse.ts';
import { EventRegistry } from '../modules/events/registry.ts';
import { createDefaultEventRegistry } from '../modules/events/default-registry.ts';
import { createLocalD1 } from '../services/local-d1.mjs';

const event = (id, extra = {}) => ({ id, type: 'library-item-updated.v1', occurredAt: new Date().toISOString(), aggregateType: 'library-item', aggregateId: 'item', actorUserId: null, correlationId: 'test', payload: {}, ...extra });

test('cloud event authority preserves delivery, fencing, stream isolation and transactional catalog handoff', async t => {
  const keys = ['NOVI_EVENT_STORE', 'NOVI_CATALOG_STORE', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'NOVI_SERVER_ID'];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_EVENT_STORE: 'supabase', NOVI_CATALOG_STORE: 'supabase', SUPABASE_URL: 'https://events.example.test', SUPABASE_SECRET_KEY: 'test-key', NOVI_SERVER_ID: 'home' });
  const pg = freshPGlite(); let unavailable = false;
  const local = { prepare() { throw Error('Unexpected SQLite access'); }, batch() { throw Error('Unexpected SQLite write'); } };
  const repo = new D1OutboxRepository(local);
  const scalar = async (sql, values = []) => (await pg.query(sql, values)).rows[0]?.value;
  const count = () => scalar('select count(*)::integer as value from novi_event_outbox');
  try {
    await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const name of ['202610170002_catalog.sql', '202610170009_event_outbox.sql', '202610170009_event_outbox.sql']) await pg.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
    await pg.exec('set role service_role');
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init); const url = new URL(request.url);
      assert.equal(url.origin, 'https://events.example.test');
      assert.equal(request.headers.get('apikey'), 'test-key');
      if (unavailable) return Response.json({ message: 'private token=do-not-leak' }, { status: 503 });
      const name = url.pathname.split('/').at(-1);
      assert.ok(['novi_enqueue_event', 'novi_bridge_catalog_events', 'novi_claim_event', 'novi_mutate_event', 'novi_event_consumer_processed', 'novi_client_events'].includes(name));
      const body = await request.json();
      assert.equal(body.p_server_id, process.env.NOVI_SERVER_ID);
      const entries = Object.entries(body);
      const args = entries.map(([, value]) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
      const params = entries.map(([key], i) => { assert.match(key, /^p_[a-z_]+$/); return `${key}=>$${i + 1}`; });
      try { return Response.json(await scalar(`select public.${name}(${params.join(',')}) as value`, args) ?? null); }
      catch { return Response.json({ message: 'private database error' }, { status: 400 }); }
    };

    await t.test('enqueue is idempotent, rejects changed identities and never writes locally', async () => {
      const first = event('one'); await repo.enqueue(first); await repo.enqueue(first);
      assert.equal(await count(), 1);
      await assert.rejects(repo.enqueue({ ...first, payload: { changed: true } }), EventStorageError);
      await assert.rejects(repo.enqueue(event('bad', { audience: 'user' })), EventStorageError);
      await assert.rejects(commitWithEvent(local, [], first), EventStorageError);
      await assert.rejects(repo.ready(), EventStorageError);
    });

    await t.test('successful consumers survive retry of a failed consumer', async () => {
      let calls = 0; let failures = 0;
      const registry = new EventRegistry();
      registry.register('library-item-updated.v1', 'good', async () => { calls++; });
      registry.register('library-item-updated.v1', 'retry', async () => { if (++failures === 1) throw Error('token=private'); });
      assert.deepEqual(await dispatchOutbox(local, registry), { inspected: 1, published: 0, failed: 1 });
      assert.equal(await scalar("select last_error as value from novi_event_outbox where id='one'"), 'Event delivery failed.');
      assert.equal(await scalar("select next_attempt_at>now() as value from novi_event_outbox where id='one'"), true);
      await pg.exec("update novi_event_outbox set next_attempt_at=now()-interval '1 second'");
      assert.deepEqual(await dispatchOutbox(local, registry), { inspected: 1, published: 1, failed: 0 });
      assert.equal(calls, 1); assert.equal(failures, 2);
    });

    await t.test('claims exclude concurrent dispatchers and stale tokens cannot mutate a recovered event', async () => {
      await repo.enqueue(event('lease'));
      const old = await claimCloudEvent(); assert.equal(old.id, 'lease');
      assert.equal(await claimCloudEvent(), null);
      assert.equal(await mutateCloudEvent(old, 'renew'), true);
      await pg.exec("update novi_event_outbox set lease_until=now()-interval '1 second' where id='lease'");
      const recovered = await claimCloudEvent(); assert.notEqual(recovered.claimToken, old.claimToken);
      for (const action of ['renew', 'consumer', 'publish', 'fail']) assert.equal(await mutateCloudEvent(old, action, 'stale'), false);
      process.env.NOVI_SERVER_ID = 'away';
      assert.equal(await mutateCloudEvent(recovered, 'publish'), false);
      process.env.NOVI_SERVER_ID = 'home';
      assert.equal(await mutateCloudEvent(recovered, 'publish'), true);
    });

    await t.test('ten failures dead-letter an event without an unbounded retry loop', async () => {
      await repo.enqueue(event('dead'));
      const registry = new EventRegistry(); registry.register('library-item-updated.v1', 'always-fails', async () => { throw Error(); });
      for (let i = 0; i < 10; i++) {
        assert.equal((await dispatchOutbox(local, registry, 1)).failed, 1);
        await pg.exec("update novi_event_outbox set next_attempt_at=now()-interval '1 second' where id='dead'");
      }
      assert.equal(await scalar("select attempts as value from novi_event_outbox where id='dead'"), 10);
      assert.ok(await scalar("select dead_lettered_at as value from novi_event_outbox where id='dead'"));
      assert.equal(await claimCloudEvent(), null);
    });

    await t.test('catalog handoff is atomic, idempotent and requires no local database', async () => {
      const item = { id: 'item', kind: 'movie', preferred_title: 'Item', sort_title: 'item', state: 'active' };
      await pg.query("select novi_upsert_catalog('home',$1::jsonb,'[]'::jsonb)", [JSON.stringify([item])]);
      const input = event('catalog');
      await pg.query("insert into novi_catalog_events(server_id,id,event,created_at) values('home','catalog',$1::jsonb,now())", [JSON.stringify(input)]);
      await bridgeCatalogEvents(local); await bridgeCatalogEvents(local);
      assert.ok(await scalar("select delivered_at as value from novi_catalog_events where id='catalog'"));
      assert.equal(await scalar("select count(*)::integer as value from novi_event_outbox where id='catalog'"), 1);
      await repo.enqueue(event('collision'));
      await pg.query("insert into novi_catalog_events(server_id,id,event,created_at) values('home','collision',$1::jsonb,now())", [JSON.stringify(event('collision', { payload: { changed: true } }))]);
      await assert.rejects(bridgeCatalogEvents(local), EventStorageError);
      assert.equal(await scalar("select delivered_at as value from novi_catalog_events where id='collision'"), null);
      await pg.exec("delete from novi_catalog_events where id='collision'");
    });

    await t.test('lease loss during a handler prevents its stale dispatcher from acknowledging or publishing', async () => {
      await pg.exec("update novi_event_outbox set published_at=now() where published_at is null and dead_lettered_at is null");
      await repo.enqueue(event('slow'));
      let entered; let release;
      const started = new Promise(resolve => { entered = resolve; });
      const held = new Promise(resolve => { release = resolve; });
      const registry = new EventRegistry(); registry.register('library-item-updated.v1', 'slow-consumer', async () => { entered(); await held; });
      const dispatching = dispatchOutbox(local, registry, 1);
      await started;
      await pg.exec("update novi_event_outbox set lease_until=now()-interval '1 second' where id='slow'");
      const recovered = await claimCloudEvent();
      release();
      assert.deepEqual(await dispatching, { inspected: 1, published: 0, failed: 0 });
      assert.equal(await scalar("select count(*)::integer as value from novi_event_consumers where event_id='slow'"), 0);
      assert.equal(await mutateCloudEvent(recovered, 'publish'), true);
    });

    await t.test('client streams filter before pagination, isolate users/servers and redact nested secrets', async () => {
      for (let i = 0; i < 5; i++) await repo.enqueue(event(`hidden-${i}`, { audience: 'user', audienceUserId: 'bob' }));
      await repo.enqueue(event('alice', { type: 'playback-stopped.v1', actorUserId: 'alice', payload: { safe: 1, nested: [{ streamUrl: 'https://private', token: 'secret' }] } }));
      await repo.enqueue(event('admin', { type: 'task-completed.v1' }));
      const stream = await clientEvents(undefined, 'alice', false, 'slow', 1);
      assert.deepEqual(stream.map(e => e.id), ['alice']);
      assert.deepEqual(stream[0].payload, { safe: 1, nested: [{ streamUrl: '[redacted]', token: '[redacted]' }] });
      assert.deepEqual(await clientEvents(undefined, 'alice', false, 'alice'), []);
      assert.deepEqual((await clientEvents(undefined, 'alice', true, 'alice')).map(e => e.id), ['admin']);
      process.env.NOVI_SERVER_ID = 'away';
      assert.deepEqual(await clientEvents(undefined, 'alice', true, null), []);
      process.env.NOVI_SERVER_ID = 'home';
      await repo.enqueue(event('late', { occurredAt: '2000-01-01T00:00:00.000Z' }));
      assert.deepEqual((await clientEvents(undefined, 'alice', false, 'alice')).map(e => e.id), ['late']);
    });

    await t.test('cloud outages fail closed and error details remain sanitized', async () => {
      unavailable = true;
      for (const operation of [() => repo.enqueue(event('outage')), () => clientEvents(local, 'alice', true, null), () => dispatchOutbox(local, new EventRegistry()), () => bridgeCatalogEvents(local)]) {
        await assert.rejects(operation, e => e instanceof EventStorageError && !e.message.includes('private'));
      }
      unavailable = false;
      process.env.NOVI_EVENT_STORE = 'typo'; assert.throws(cloudEventsEnabled, EventStorageError);
      process.env.NOVI_EVENT_STORE = 'supabase'; process.env.NOVI_CATALOG_STORE = 'local'; assert.throws(cloudEventsEnabled, EventStorageError);
      process.env.NOVI_CATALOG_STORE = 'supabase';
    });

    await t.test('browser database roles cannot read tables or call delivery/stream RPCs', async () => {
      for (const role of ['anon', 'authenticated']) {
        await pg.exec(`set role ${role}`);
        for (const sql of ["select * from novi_event_outbox", "select * from novi_event_consumers", "select novi_claim_event('home')", "select novi_client_events('home','alice',true)", "select novi_enqueue_event('home','{}'::jsonb)", "select novi_bridge_catalog_events('home')", "select novi_mutate_event('home','one',gen_random_uuid(),'publish')", "select novi_event_consumer_processed('home','one','good')"]) await assert.rejects(pg.exec(sql), e => e.code === '42501');
        await pg.exec('reset role');
      }
      assert.equal(await scalar("select count(*)::integer as value from pg_class where relname in ('novi_event_outbox','novi_event_consumers') and relrowsecurity"), 2);
    });

    await t.test('replaying the activity consumer after an acknowledgement gap creates one record', async () => {
      const root = await mkdtemp(join(tmpdir(), 'novi-event-activity-'));
      const db = createLocalD1(join(root, 'local.sqlite3'));
      try {
        const handler = createDefaultEventRegistry(db).consumers('library-item-updated.v1')[0][1];
        await handler(event('activity')); await handler(event('activity'));
        assert.equal((await db.prepare("select count(*) as n from activity_log where id='event:activity'").first()).n, 1);
      } finally { db.close(); await rm(root, { recursive: true, force: true }); }
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
    await pg.close();
  }
});
