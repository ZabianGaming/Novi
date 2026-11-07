import test from 'node:test';
import assert from 'node:assert/strict';
import { pairingIssuer } from '../modules/accounts/tv-pairing-issuer.ts';

function fixture() {
  const user = { id: 'approved-user', email: 'member@novi.test', email_confirmed_at: '2026-01-01', app_metadata: { novi_access: true, novi_server_id: 'preview' } };
  let factors = { data: { factors: [] }, error: null }, generatedId = user.id;
  const calls = [];
  const admin = { auth: { admin: {
    getUserById: async id => { calls.push(['lookup', id]); return { data: { user }, error: null }; },
    mfa: { listFactors: async () => factors },
    generateLink: async body => { calls.push(['generate', body]); return { data: { user: { id: generatedId }, properties: { hashed_token: 'a'.repeat(64) } }, error: null }; },
  } } };
  return { user, calls, issuer: pairingIssuer(admin, { ownerEmail: 'owner@novi.test', serverId: 'preview' }),
    factors: value => { factors = value; }, wrongUser: () => { generatedId = 'wrong-user'; } };
}
test('issuance uses a fresh canonical account and never accepts caller email or another UID', async () => {
  const f = fixture();
  assert.equal((await f.issuer.issue('approved-user')).userId, 'approved-user');
  assert.deepEqual(f.calls.at(-1), ['generate', { type: 'magiclink', email: 'member@novi.test' }]);
  f.wrongUser(); await assert.rejects(f.issuer.issue('approved-user'), error => error.code === 'pairing_issue_failed');
  await assert.rejects(f.issuer.issue('another-user'), error => error.status === 403);
});
test('revoked access, server swaps, bans and unconfirmed accounts cannot exchange', async () => {
  for (const alter of [u => { u.app_metadata.novi_access = false; }, u => { u.app_metadata.novi_server_id = 'production'; },
    u => { u.banned_until = '2099-01-01'; }, u => { u.email_confirmed_at = null; }]) {
    const f = fixture(); alter(f.user);
    await assert.rejects(f.issuer.issue('approved-user'), error => error.status === 403);
    assert.equal(f.calls.filter(c => c[0] === 'generate').length, 0);
  }
});
test('verified MFA and failed factor checks fail closed before generating a credential', async () => {
  const f = fixture(); f.factors({ data: { factors: [{ status: 'verified' }] }, error: null });
  await assert.rejects(f.issuer.issue('approved-user'), error => error.code === 'pairing_mfa_required');
  f.factors({ data: null, error: new Error('private') });
  await assert.rejects(f.issuer.issue('approved-user'), error => error.status === 503);
  assert.equal(f.calls.filter(c => c[0] === 'generate').length, 0);
});
