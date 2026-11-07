import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import qrcode from "qrcode-generator";
import ts from "typescript";
import { capturePairingCode, rememberPairingCode, pairingLoginHref, pairingLoginReturnTo } from "../app/tv/connect/code.ts";

const flush = () => new Promise(resolve => setImmediate(resolve));
async function harness(enabled = true, extra = {}) {
  const source = await readFile(new URL('../installer/webos/standalone/pairing.js', import.meta.url), 'utf8');
  const fields = new Map(), calls = [], timers = new Map(), listeners = new Map();
  let now = 1000000, nextTimer = 0, status = 'pending', startFailure = false, approved = 0, redemption = 'ready';
  class FakeDate extends Date { static now() { return now; } }
  const root = { hidden: true, querySelector(selector) {
    const key = /data-pair="([^"]+)"/.exec(selector)[1];
    if (!fields.has(key)) fields.set(key, { hidden: ['image', 'code', 'address', 'cancel'].includes(key), disabled: false, textContent: '', removeAttribute(name) { delete this[name]; } });
    return fields.get(key);
  } };
  const document = { visibilityState: 'visible', addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const window = { qrcode };
  const fetch = async (url, options) => {
    const operation = url.split('/').at(-1);
    calls.push({ operation, options, body: options.body && JSON.parse(options.body) });
    if (operation === 'capabilities') return Response.json({ enabled });
    if (operation === 'start') {
      if (startFailure) return Response.json({ code: 'pairing_rate_limited' }, { status: 429, headers: { 'retry-after': '15' } });
      return Response.json({ id: 'a'.repeat(32), deviceSecret: 'b'.repeat(43), code: 'ABCD-EFGH',
        expiresAt: new Date(now + 300000).toISOString(), verificationUriComplete: 'https://novi.test/tv/connect#code=ABCD-EFGH' });
    }
    if (operation === 'status') return Response.json({ state: status });
    if (operation === 'redeem') return Response.json({ state: redemption, grant: { userId: 'approved-user', tokenHash: 'a'.repeat(64) }, signedIn: true });
    return Response.json({ state: 'cancelled' });
  };
  vm.runInNewContext(source, { window, document, fetch, URL, Date: FakeDate, AbortController, encodeURIComponent,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id; }, clearTimeout: id => timers.delete(id),
  });
  const controller = window.createNoviTvPairing(root, { origin: 'https://novi.test', target: 'ipk', onApproved: () => approved++, ...extra });
  return { root, calls, fields, controller, timers, listeners,
    setStatus: value => { status = value; }, failStart: () => { startFailure = true; }, approvals: () => approved,
    setRedemption: value => { redemption = value; },
    async visibility(value) { document.visibilityState = value; listeners.get('visibilitychange')(); await flush(); },
    async advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
      }
      now = end; await flush();
    },
  };
}

test('approved TV exchanges once, commits before completion, acknowledges without cancelling, and browser sends cookies', async () => {
  let saved = 0, signedIn = 0;
  const h = await harness(true, { target: 'browser', onSession: async (data, current) => {
    assert.equal(data.grant.userId, 'approved-user'); assert.equal(current(), true); saved++;
  }, onSignedIn: () => { assert.equal(saved, 1); signedIn++; } });
  h.controller.show(); await flush(); h.fields.get('start').onclick(); await flush();
  h.setStatus('approved'); await h.advance(5000); await flush();
  assert.equal(signedIn, 1); assert.equal(h.root.hidden, true);
  assert.equal(h.calls.filter(c => c.operation === 'redeem').length, 1);
  assert.equal(h.calls.filter(c => c.operation === 'ack').length, 1);
  assert.ok(h.calls.every(c => c.options.credentials === 'same-origin'));
  h.controller.hide(); await h.advance(60000);
  assert.equal(h.calls.filter(c => c.operation === 'cancel').length, 0);
});

test('a cancelled login cannot commit a late sign-in result, and consumed OTP errors require new approval', async () => {
  let finish, currentCheck, completed = 0;
  const h = await harness(true, { onSession: (_data, current) => { currentCheck = current; return new Promise(resolve => { finish = resolve; }); }, onSignedIn: () => completed++ });
  h.controller.show(); await flush(); h.fields.get('start').onclick(); await flush(); h.setStatus('approved'); await h.advance(5000);
  assert.equal(h.controller.cancelForPassword(), false, 'password sign-in cannot race an active exchange');
  h.controller.hide(); assert.equal(currentCheck(), false); finish(); await flush();
  assert.equal(completed, 0); assert.equal(h.calls.filter(c => c.operation === 'ack').length, 0);
  const failed = await harness(true, { onSession: async () => { throw new Error('OTP consumed'); } });
  failed.controller.show(); await flush(); failed.fields.get('start').onclick(); await flush(); failed.setStatus('approved'); await failed.advance(5000);
  assert.match(failed.fields.get('status').textContent, /Get a new code/);
  assert.equal(failed.fields.get('start').hidden, false);
  await failed.advance(60000); assert.equal(failed.calls.filter(c => c.operation === 'redeem').length, 1);
});

test('TV pairing stays hidden when disabled and does not create requests in the background', async () => {
  const h = await harness(false);
  h.controller.show(); await flush();
  assert.equal(h.root.hidden, true);
  await h.advance(600000);
  assert.deepEqual(h.calls.map(call => call.operation), ['capabilities']);
  assert.equal(h.timers.size, 0);
  h.controller.dispose(); assert.equal(h.listeners.size, 0);
});

test('TV QR code encodes only the phone URL, polls while visible, and stops on approval', async () => {
  const h = await harness();
  h.controller.show(); await flush();
  assert.equal(h.root.hidden, false);
  assert.equal(h.fields.get('start').hidden, true, 'QR appears without a Show QR code action');
  assert.equal(h.fields.get('status').textContent, '', 'idle QR has no waiting caption');
  assert.equal(h.fields.has('cancel'), false, 'QR has no cancel button');
  assert.equal(h.calls.filter(call => call.operation === 'start').length, 1);
  h.controller.show(); await flush();
  assert.equal(h.calls.filter(call => call.operation === 'start').length, 1, 'repeated display must preserve the current QR and polling');
  h.fields.get('start').onclick(); await flush();
  assert.equal(h.fields.get('code').textContent, 'ABCD-EFGH');
  assert.ok(h.fields.get('image').src.startsWith('data:image/svg+xml'));
  const svg = decodeURIComponent(h.fields.get('image').src.split(',').slice(1).join(','));
  assert.match(svg, /<svg/); assert.match(svg, /fill="white"/); assert.doesNotMatch(svg, /bbbbbbbb|deviceSecret/);
  assert.equal(h.calls[1].options.credentials, 'omit');
  await h.advance(5000);
  assert.equal(h.calls.filter(call => call.operation === 'status').length, 1);
  await h.visibility('hidden'); await h.advance(60000);
  assert.equal(h.calls.filter(call => call.operation === 'status').length, 1);
  await h.visibility('visible'); h.setStatus('approved'); await h.advance(5000);
  assert.equal(h.approvals(), 1);
  assert.equal(h.timers.size, 0);
  await h.visibility('hidden'); await h.visibility('visible'); await h.advance(60000);
  assert.equal(h.approvals(), 1, 'visibility must not trigger a second approval');
  assert.equal(h.fields.get('image').hidden, true);
  h.controller.dispose();
});

test('leaving TV login cancels the code and stops polling; expiry and retries remain recoverable', async () => {
  const h = await harness(); h.controller.show(); await flush();
  h.fields.get('start').onclick(); await flush();
  h.controller.hide(); await flush();
  assert.ok(h.calls.some(call => call.operation === 'cancel'));
  const count = h.calls.length; await h.advance(60000); assert.equal(h.calls.length, count);
  h.controller.show(); await flush(); await h.visibility('hidden'); await h.advance(310000); await h.visibility('visible');
  assert.equal(h.fields.get('image').hidden, true);
  assert.match(h.fields.get('status').textContent, /expired/);
  h.failStart(); h.fields.get('start').onclick(); await flush();
  assert.equal(h.fields.get('start').disabled, true);
  await h.advance(14000); assert.equal(h.fields.get('start').disabled, true);
  await h.advance(1000); assert.equal(h.fields.get('start').disabled, false);
  h.controller.dispose();
});

test('phone approval keeps the login progress view active through retries and restores it on expiry', async () => {
  const states = [], busy = [];
  const h = await harness(true, { onSignInState: value => states.push(value), onExchangeBusy: value => busy.push(value), onSession: async () => {} });
  h.controller.show(); await flush(); h.setRedemption('busy'); h.setStatus('approved'); await h.advance(5000);
  assert.deepEqual(states, [true]); assert.deepEqual(busy, [true, false]);
  assert.equal(h.controller.cancelForPassword(), false, 'password login must not replace a pending phone session');
  await h.advance(5000); assert.deepEqual(states, [true], 'retry does not flash the form again');
  await h.advance(300000); assert.deepEqual(states, [true, false]);
  assert.equal(h.fields.get('start').hidden, false); assert.match(h.fields.get('status').textContent, /expired/);
  h.controller.dispose();
});

test('phone capture removes scanned fragments and restores a short-lived code', () => {
  const values = new Map(), replaced = [];
  const view = { location: { hash: '#code=abcd-efgh', pathname: '/tv/connect', search: '' },
    history: { replaceState: (_data, _unused, path) => replaced.push(path) },
    sessionStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
  };
  assert.equal(capturePairingCode(view), 'ABCD-EFGH');
  assert.deepEqual(replaced, ['/tv/connect']);
  view.location.hash = '';
  assert.equal(capturePairingCode(view), 'ABCD-EFGH');
  rememberPairingCode(view, ''); assert.equal(capturePairingCode(view), '');
  view.location.hash = '#code=ABCD-EFGH';
  Object.defineProperty(view, 'sessionStorage', { get() { throw new Error('Storage denied'); } });
  assert.equal(capturePairingCode(view), 'ABCD-EFGH', 'scanned and manual codes still work without storage');
});

test('phone login fragment preserves the scanned code across unavailable or cleared session storage', () => {
  for (const mode of ['blocked', 'cleared']) {
    const storage = new Map();
    const view = { location: { hash: '#code=abcd-efgh', pathname: '/tv/connect', search: '' }, history: { replaceState() {} },
      sessionStorage: { getItem: name => storage.get(name), setItem: (name, value) => { if (mode === 'blocked') throw new Error('Storage denied'); storage.set(name, value); }, removeItem: name => storage.delete(name) } };
    const code = capturePairingCode(view);
    const login = new URL(pairingLoginHref(code), 'https://novi.stream');
    assert.equal(login.search, '?returnTo=%2Ftv%2Fconnect');
    assert.equal(login.hash, '#tv-code=ABCD-EFGH');
    storage.clear();
    const destination = pairingLoginReturnTo({ location: { hash: login.hash } }, '/tv/connect');
    assert.equal(destination, '/tv/connect#code=ABCD-EFGH');
    view.location.hash = new URL(destination, login).hash;
    assert.equal(capturePairingCode(view), 'ABCD-EFGH');
  }
  assert.equal(pairingLoginHref('invalid'), '/login?returnTo=%2Ftv%2Fconnect');
  assert.equal(pairingLoginReturnTo({ location: { hash: '#tv-code=ABCD-EFGH&returnTo=https://foreign.invalid' } }, '/account'), '/account');
  assert.equal(pairingLoginReturnTo({ location: { hash: '#tv-code=invalid' } }, '/tv/connect'), '/tv/connect');
});

test('successful phone password login restores its code in the return fragment without depending on storage', async () => {
  const source = ts.transpileModule(await readFile(new URL('../app/login/login-client.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const jsx = await import('react/jsx-runtime');
  const codeHelpers = await import('../app/tv/connect/code.ts');
  for (const scenario of ['phone', 'normal', 'failure']) {
    const redirects = [], calls = [];
    const window = { location: { hash: '#tv-code=ABCD-EFGH', replace: path => redirects.push(['replace', path]), assign: path => redirects.push(['assign', path]) } };
    Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('Storage unavailable'); } });
    const dependencies = {
      react: { useState: initial => [initial, () => {}], useRef: initial => ({ current: initial }), useEffect() {} },
      'react/jsx-runtime': jsx,
      '@supabase/ssr': { createBrowserClient: () => ({ auth: { signInWithPassword: async () => { calls.push('password'); return { error: scenario === 'failure' ? new Error('Fixture failure') : null }; } } }) },
      '@/modules/accounts/complete-sign-in': { completeNoviSignIn: async () => { calls.push('access'); }, NoviSignInError: class extends Error {} },
      '../tv/connect/code': codeHelpers, '../tv/controls': {}, '../tv/secondary-model': {}, './tv-pairing-panel': {}, './login.module.css': { default: {} },
    };
    const scope = { exports: {}, window, FormData: class { get(name) { return name === 'email' ? 'test@example.invalid' : 'fixture-password'; } },
      require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
    vm.runInNewContext(source, scope);
    const tree = scope.exports.LoginClient({ configured: true, url: 'https://auth.invalid', publishableKey: 'fixture', returnTo: scenario === 'normal' ? '/account' : '/tv/connect', error: null });
    const form = tree.props.children[0];
    await form.props.onSubmit({ preventDefault() {}, currentTarget: {} });
    assert.deepEqual(redirects, scenario === 'failure' ? [] : scenario === 'normal' ? [['assign', '/account']] : [['replace', '/tv/connect#code=ABCD-EFGH']]);
    assert.deepEqual(calls, scenario === 'failure' ? ['password'] : ['password', 'access']);
  }
});

test('phone scan redirects straight to login and approves automatically on return, with safe fallbacks', async () => {
  const source = ts.transpileModule(await readFile(new URL('../app/tv/connect/screen.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const jsx = await import('react/jsx-runtime'), codeHelpers = await import('../app/tv/connect/code.ts');
  for (const scenario of ['signed-in', 'signed-out', 'login-return', 'disabled', 'storage-blocked', 'no-code', 'account-changed']) {
    const cells = [], cleanups = new Map(), effects = [], calls = [], storage = new Map();
    const redirects = [];
    let cursor = 0;
    const hooks = {
      useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = initial; return [cells[index], value => { cells[index] = typeof value === 'function' ? value(cells[index]) : value; }]; },
      useRef(initial) { const index = cursor++; if (!(index in cells)) cells[index] = { current: initial }; return cells[index]; },
      useEffect(fn, deps) {
        const index = cursor++, previous = cells[index];
        if (!deps || !previous || deps.some((value, at) => previous[at] !== value)) {
          cells[index] = deps; effects.push(() => { cleanups.get(index)?.(); cleanups.set(index, fn()); });
        }
      },
    };
    const window = { location: { hash: ['login-return', 'no-code'].includes(scenario) ? '' : '#code=ABCD-EFGH', pathname: '/tv/connect', search: '', replace: path => redirects.push(path) }, history: { replaceState() {} },
      sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    };
    if (scenario === 'login-return') rememberPairingCode(window, 'ABCD-EFGH');
    if (scenario === 'storage-blocked') Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('Storage denied'); } });
    const scope = { exports: {}, window, AbortController, setTimeout, clearTimeout, Promise,
      fetch: async (_url, options) => {
        const op = _url.split('/').at(-1); calls.push({ op, body: JSON.parse(options.body) });
        return scenario === 'account-changed' ? Response.json({ code: 'pairing_account_changed' }, { status: 409 }) : Response.json({ state: 'approved' });
      },
      require: name => name === 'react' ? hooks : name === 'react/jsx-runtime' ? jsx : name === './code' ? codeHelpers : name === 'next/link' ? { default: () => null } : { default: new Proxy({}, { get: (_target, key) => key }) },
    };
    vm.runInNewContext(source, scope);
    function render() { cursor = 0; const tree = scope.exports.ConnectTv({ enabled: scenario !== 'disabled', user: ['signed-out', 'storage-blocked'].includes(scenario) ? null : { id: 'phone-owner', displayName: 'Test User', email: 'test@example.invalid' } }); while (effects.length) effects.shift()(); return tree; }
    function find(tree, predicate) {
      if (!tree || typeof tree !== 'object') return null;
      if (Array.isArray(tree)) return tree.map(child => find(child, predicate)).find(Boolean);
      if (predicate(tree)) return tree;
      return find(tree.props?.children, predicate);
    }
    try {
      render(); await flush(); const tree = render();
      if (['signed-in', 'login-return', 'account-changed'].includes(scenario)) {
        assert.deepEqual(calls.map(call => call.op), ['approve']);
        assert.equal(calls[0].body.accountId, 'phone-owner'); assert.equal(calls[0].body.confirm, true);
        assert.equal(calls[0].body.code, 'ABCD-EFGH');
        if (scenario === 'account-changed') assert.ok(find(tree, item => item.props?.role === 'status' && /account changed/.test(item.props.children)));
        else assert.equal(storage.size, 0, 'successful automatic connection clears the saved code');
        await flush(); render(); assert.equal(calls.length, 1, 'rerenders do not repeat approval');
      } else assert.equal(calls.length, 0);
      assert.deepEqual(redirects, ['signed-out', 'storage-blocked'].includes(scenario) ? ['/login?returnTo=%2Ftv%2Fconnect#tv-code=ABCD-EFGH'] : []);
      assert.ok(redirects.every(path => !new URL(path, 'https://novi.stream').search.includes('ABCD')), 'code never enters an HTTP query');
      if (scenario === 'no-code') assert.ok(find(tree, item => item.type === 'form'), 'manual code fallback remains available');
    } finally { for (const cleanup of cleanups.values()) cleanup?.(); }
  }
});
