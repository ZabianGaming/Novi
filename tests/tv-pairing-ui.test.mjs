import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import qrcode from "qrcode-generator";
import ts from "typescript";
import { capturePairingCode, rememberPairingCode } from "../app/tv/connect/code.ts";

const flush = () => new Promise(resolve => setImmediate(resolve));
async function harness(enabled = true, extra = {}) {
  const source = await readFile(new URL('../installer/webos/standalone/pairing.js', import.meta.url), 'utf8');
  const fields = new Map(), calls = [], timers = new Map(), listeners = new Map();
  let now = 1000000, nextTimer = 0, status = 'pending', startFailure = false, approved = 0;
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
    if (operation === 'redeem') return Response.json({ state: 'ready', grant: { userId: 'approved-user', tokenHash: 'a'.repeat(64) }, signedIn: true });
    return Response.json({ state: 'cancelled' });
  };
  vm.runInNewContext(source, { window, document, fetch, URL, Date: FakeDate, AbortController, encodeURIComponent,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id; }, clearTimeout: id => timers.delete(id),
  });
  const controller = window.createNoviTvPairing(root, { origin: 'https://novi.test', target: 'ipk', onApproved: () => approved++, ...extra });
  return { root, calls, fields, controller, timers, listeners,
    setStatus: value => { status = value; }, failStart: () => { startFailure = true; }, approvals: () => approved,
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

test('TV cancellation and expiry remove the code and stop polling; retry honors server backoff', async () => {
  const h = await harness(); h.controller.show(); await flush();
  h.fields.get('start').onclick(); await flush();
  h.fields.get('cancel').onclick(); await flush();
  assert.ok(h.calls.some(call => call.operation === 'cancel'));
  const count = h.calls.length; await h.advance(60000); assert.equal(h.calls.length, count);
  h.fields.get('start').onclick(); await flush(); await h.visibility('hidden'); await h.advance(310000); await h.visibility('visible');
  assert.equal(h.fields.get('image').hidden, true);
  assert.match(h.fields.get('status').textContent, /expired/);
  h.failStart(); h.fields.get('start').onclick(); await flush();
  assert.equal(h.fields.get('start').disabled, true);
  await h.advance(14000); assert.equal(h.fields.get('start').disabled, true);
  await h.advance(1000); assert.equal(h.fields.get('start').disabled, false);
  h.controller.dispose();
});

test('phone capture removes fragments and restores a short-lived code without putting it in a login URL', () => {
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

test('phone screen looks up a scanned code and requires an explicit approval or cancellation', async () => {
  const source = ts.transpileModule(await readFile(new URL('../app/tv/connect/screen.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const jsx = await import('react/jsx-runtime'), codeHelpers = await import('../app/tv/connect/code.ts');
  for (const operation of ['approve', 'decline']) {
    const cells = [], cleanups = new Map(), effects = [], calls = [], storage = new Map();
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
    const window = { location: { hash: '#code=ABCD-EFGH', pathname: '/tv/connect', search: '' }, history: { replaceState() {} },
      sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    };
    const scope = { exports: {}, window, AbortController, setTimeout, clearTimeout, Promise,
      fetch: async (_url, options) => {
        const op = _url.split('/').at(-1); calls.push({ op, body: JSON.parse(options.body) });
        return Response.json({ state: op === 'approve' ? 'approved' : op === 'decline' ? 'cancelled' : 'pending', label: 'Living room', target: 'ipk', expiresAt: new Date(Date.now() + 300000).toISOString() });
      },
      require: name => name === 'react' ? hooks : name === 'react/jsx-runtime' ? jsx : name === './code' ? codeHelpers : name === 'next/link' ? { default: () => null } : { default: new Proxy({}, { get: (_target, key) => key }) },
    };
    vm.runInNewContext(source, scope);
    function render() { cursor = 0; const tree = scope.exports.ConnectTv({ enabled: true, user: { id: 'phone-owner', displayName: 'Test User', email: 'test@example.invalid' } }); while (effects.length) effects.shift()(); return tree; }
    function find(tree, predicate) {
      if (!tree || typeof tree !== 'object') return null;
      if (Array.isArray(tree)) return tree.map(child => find(child, predicate)).find(Boolean);
      if (predicate(tree)) return tree;
      return find(tree.props?.children, predicate);
    }
    try {
      render(); await flush(); const tree = render();
      assert.deepEqual(calls.map(call => call.op), ['lookup'], 'scanning must never approve automatically');
      assert.equal(calls[0].body.accountId, 'phone-owner');
      const button = find(tree, item => item.type === 'button' && item.props.children === (operation === 'approve' ? 'Connect TV' : 'Cancel'));
      assert.ok(button); button.props.onClick(); await flush(); render();
      assert.deepEqual(calls.map(call => call.op), ['lookup', operation]);
      assert.equal(calls[1].body.confirm, operation === 'approve');
      assert.equal(storage.size, 0, 'terminal outcomes clear the remembered phone code');
    } finally { for (const cleanup of cleanups.values()) cleanup?.(); }
  }
});
