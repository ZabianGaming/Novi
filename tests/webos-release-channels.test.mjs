import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { webosTargets } from '../scripts/build-webos.mjs';
import { parseWebosReleaseArgs, webosReleasePlan } from '../scripts/webos-release-plan.mjs';

test('production standalone packaging has a distinct identity, origin and release namespace', () => {
  const plan = webosReleasePlan({ target: 'standalone-production', mode: '--dry-run', branch: 'codex/tv-qr-login', version: '0.6.22' });
  assert.equal(plan.origin, 'https://novi.stream');
  assert.equal(plan.id, 'org.novi.tv'); assert.equal(plan.tag, 'webos-production-v0.6.22'); assert.equal(plan.prerelease, false);
  assert.notEqual(plan.id, webosTargets.standalone.id); assert.notEqual(plan.origin, webosTargets.standalone.origin);
  assert.throws(() => webosReleasePlan({ target: 'standalone-production', mode: '--publish', branch: 'codex/test', version: '0.6.22' }), /from main/);
  assert.equal(webosReleasePlan({ target: 'standalone-production', mode: '--publish', branch: 'main', version: '0.6.22' }).channel, 'production');
  assert.equal(webosReleasePlan({ target: 'standalone', mode: '--publish', branch: 'codex/test', version: '0.6.22' }).tag, 'webos-v0.6.22');
  assert.throws(() => webosReleasePlan({ target: 'production', mode: '--dry-run', branch: 'main', version: '0.6.22' }), /standalone/);
});

test('release CLI preserves the preview default and requires deliberate production selection', () => {
  assert.deepEqual(parseWebosReleaseArgs(['--dry-run']), { mode: '--dry-run', target: 'standalone' });
  assert.deepEqual(parseWebosReleaseArgs(['--target', 'standalone-production', '--dry-run']), { mode: '--dry-run', target: 'standalone-production' });
  for (const args of [[], ['--publish', '--dry-run'], ['--target', 'production', '--publish'], ['--publish', '--target'], ['--publish', '--target', 'standalone', '--target', 'standalone-production']]) {
    assert.throws(() => parseWebosReleaseArgs(args));
  }
});

test('each Worker selects only its channel and matching IPK, production excludes prereleases', async () => {
  const source = ts.transpileModule(await readFile(new URL('../app/api/v1/tv/standalone/updates.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const release = (tag, app, version, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: [{ name: `${app}_${version}_all.ipk`, state: 'uploaded' }], ...extra });
  const feed = [
    release('webos-v9.0.0', 'org.novi.tv.standalone', '9.0.0', { prerelease: true }),
    release('webos-production-v0.6.22', 'org.novi.tv', '0.6.22'),
    release('webos-production-v2.0.0', 'org.novi.tv', '2.0.0', { draft: true }),
    release('webos-production-v3.0.0', 'org.novi.tv', '3.0.0', { prerelease: true }),
    release('webos-production-v4.0.0', 'org.novi.tv.standalone', '4.0.0'),
  ];
  for (const environment of ['preview', 'production']) {
    const scope = { exports: {}, process: { env: { NOVI_TV_RELEASES_TOKEN: 'fixture', NOVI_DEPLOYMENT_ENVIRONMENT: environment } }, AbortSignal,
      fetch: async (url, init) => {
        assert.equal(new URL(url).pathname, '/repos/ZabianGaming/Novi/releases');
        assert.equal(init.redirect, 'manual');
        return Response.json(feed);
      } };
    vm.runInNewContext(source, scope);
    const chosen = await scope.exports.latestWebosRelease();
    assert.equal(chosen.tag, environment === 'production' ? 'webos-production-v0.6.22' : 'webos-v9.0.0');
  }
  const attempts = [];
  const moved = { exports: {}, process: { env: { NOVI_TV_RELEASES_TOKEN: 'legacy-scoped-token' } }, AbortSignal,
    fetch: async (_url, init) => {
      const auth = init.headers.Authorization;
      attempts.push(auth);
      return auth ? new Response(null, { status: 404 }) : Response.json(feed);
    } };
  vm.runInNewContext(source, moved);
  assert.equal((await moved.exports.latestWebosRelease()).tag, 'webos-v9.0.0');
  assert.deepEqual(attempts, ['Bearer legacy-scoped-token', undefined]);
});

test('the Worker returns the GitHub download URL and digest Homebrew Channel needs, only when both verify', async () => {
  const source = ts.transpileModule(await readFile(new URL('../app/api/v1/tv/standalone/updates.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const hash = 'ab'.repeat(32);
  const asset = (version, extra = {}) => ({ name: `org.novi.tv.standalone_${version}_all.ipk`, state: 'uploaded',
    browser_download_url: `https://github.com/ZabianGaming/Novi/releases/download/webos-v${version}/org.novi.tv.standalone_${version}_all.ipk`, digest: `sha256:${hash}`, ...extra });
  const run = async (assetFields) => {
    const scope = { exports: {}, process: { env: {} }, AbortSignal,
      fetch: async () => Response.json([{ tag_name: 'webos-v1.2.3', draft: false, prerelease: true, assets: [asset('1.2.3', assetFields)] }]) };
    vm.runInNewContext(source, scope);
    return scope.exports.latestWebosRelease();
  };
  assert.deepEqual({ ...(await run({})) }, { version: '1.2.3', tag: 'webos-v1.2.3',
    ipkUrl: 'https://github.com/ZabianGaming/Novi/releases/download/webos-v1.2.3/org.novi.tv.standalone_1.2.3_all.ipk', sha256: hash });
  for (const fields of [{ digest: null }, { digest: 'sha1:abc' }, { browser_download_url: 'https://evil.example/novi.ipk' }]) {
    const release = await run(fields);
    assert.equal(release.version, '1.2.3');
    assert.equal(release.ipkUrl, undefined);
    assert.equal(release.sha256, undefined);
  }
});
