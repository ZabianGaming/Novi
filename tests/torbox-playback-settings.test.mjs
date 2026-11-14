import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as httpProblem from "../modules/http/problem.ts";

function compile(path, dependencies = {}) {
  const context = { exports: {}, Response, require: name => { if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities;
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}
const settings = compile('../modules/torbox/playback-settings.ts', {'../settings/server-configuration.ts':{
  readServerConfiguration: async (database, keys) => {
    const row = await database.prepare('').bind(...keys).first();
    return row ? [row] : [];
  },
}});
function fixture(overrides = {}) {
  const state = { user: { admin: true }, value: undefined, writes: [], schemaChecks: 0, ...overrides };
  const database = { prepare: () => ({ bind: (...values) => ({
    first: async () => state.value === undefined ? null : { value: state.value },
    run: async () => { state.writes.push(values); state.value = values[1]; },
  }) }) };
  const route = compile('../app/api/v1/admin/torbox/settings/route.ts', {
    '@/modules/accounts/roles': { isAdmin: user => user.admin },
    '@/modules/accounts/supabase-server': { getNoviUser: async () => state.user },
    '@/modules/persistence': { ensureNoviSchema: async () => { state.schemaChecks++; } },
    '@/modules/runtime': { getRuntimeBindings: () => ({ DB: state.unavailable ? undefined : database }) },
    '@/modules/torbox/playback-settings': settings,
    '@/modules/settings/server-configuration': { writeServerConfiguration: async (db, values) => {
      for (const [key, value] of Object.entries(values)) await db.prepare('').bind(key, value).run();
    }, cloudConfigurationEnabled: () => false, ConfigurationStorageError: class extends Error {} },
  });
  return { state, route, put: value => route.PUT(new Request('https://novi.test/api/v1/admin/torbox/settings', { method: 'PUT', body: JSON.stringify(value) })) };
}

test('TorBox delivery defaults to direct for existing installations and invalid legacy values', async () => {
  for (const value of [undefined, '', '{}', 'null', 'true', '0']) {
    const f = fixture({ value }); const response = await f.route.GET();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).settings.directStreamingEnabled, true);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
});

test('only administrators can read or change TorBox delivery settings', async () => {
  for (const [user, status] of [[null, 401], [{ admin: false }, 403]]) {
    const f = fixture({ user });
    assert.equal((await f.route.GET()).status, status);
    assert.equal((await f.put({ directStreamingEnabled: false })).status, status);
    assert.equal(f.state.schemaChecks, 0); assert.equal(f.state.writes.length, 0);
  }
  const unavailable = fixture({ unavailable: true });
  assert.equal((await unavailable.route.GET()).status, 503);
});

test('TorBox delivery persists a nonsecret boolean and can be switched in both directions', async () => {
  const f = fixture();
  for (const enabled of [false, true]) {
    assert.equal((await f.put({ directStreamingEnabled: enabled })).status, 200);
    assert.equal(f.state.value, JSON.stringify(enabled));
    assert.equal((await (await f.route.GET()).json()).settings.directStreamingEnabled, enabled);
    assert.equal(f.state.writes.at(-1)[0], settings.TORBOX_PLAYBACK_SETTINGS_KEY);
  }
});

test('invalid delivery setting payloads never change the persisted preference', async () => {
  const f = fixture({ value: 'false' });
  for (const value of [null, [], {}, true, { directStreamingEnabled: 'false' }, { directStreamingEnabled: 0 }, { directStreamingEnabled: null }]) {
    assert.equal((await f.put(value)).status, 400);
  }
  assert.equal((await f.route.PUT(new Request('https://novi.test', { method: 'PUT', body: '{' }))).status, 400);
  assert.equal(f.state.value, 'false'); assert.equal(f.state.writes.length, 0);
});


test('reading TorBox playback settings initializes a fresh database safely',async()=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const {createLocalD1}=await import('../services/local-d1.mjs');
  const {loadTorBoxPlaybackSettings,TORBOX_PLAYBACK_SETTINGS_KEY}=await import('../modules/torbox/playback-settings.ts');
  const root=await mkdtemp(join(tmpdir(),'novi-torbox-setting-'));const database=createLocalD1(join(root,'test.sqlite'));
  try {
    assert.equal((await loadTorBoxPlaybackSettings(database)).directStreamingEnabled,true);
    await database.prepare('INSERT INTO server_settings (key,value,updated_at) VALUES (?,?,?)').bind(TORBOX_PLAYBACK_SETTINGS_KEY,'false',new Date().toISOString()).run();
    assert.equal((await loadTorBoxPlaybackSettings(database)).directStreamingEnabled,false);
  } finally {database.close();await rm(root,{recursive:true,force:true});}
});
