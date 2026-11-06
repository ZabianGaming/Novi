# TV QR sign-in implementation

QR login is a new feature on `codex/tv-qr-login`, separate from the completed TV UI work. Both the IPK and hosted TV client will use it. A phone scans the TV's QR code, signs in on Novi if needed, reviews the TV/code, and explicitly approves. Existing email/password sign-in remains available.

## Phase 1: pairing backend

- [x] Generate independent 256-bit TV redemption secrets and 40-bit human codes.
- [x] Persist only server-scoped, domain-separated HMAC digests of codes/secrets and request peers.
- [x] Create five-minute requests using database time.
- [x] Add status, authenticated phone lookup/approval, and device cancellation.
- [x] Serialize approval, prevent account replacement, and make status non-consuming.
- [x] Enforce persistent creation/guess limits and a five-second poll interval.
- [x] Restrict table/RPC access to service role; bound request bodies and cleanup.
- [x] Support opaque-origin IPK requests only for device operations; preserve same-origin cookie protection on approval.
- [x] Test migration/RPC behavior in local PostgreSQL and disabled endpoints in compiled workerd.
- [ ] Manually review/apply `supabase/migrations/202611050001_tv_pairing.sql` when integration is ready. **Not applied by phase 1.**

`NOVI_TV_PAIRING_ENABLED` is absent/false by default. Keep it off in hosted environments until phase 3 is complete. Disabled endpoints do not contact pairing storage. No TV package/UI change is required for this phase. No Supabase session tokens, passwords, or email addresses are stored in pairing rows.

The server's existing Supabase secret peppers the digests; no additional credential is required. Rotating it invalidates pending five-minute pairing requests. Supabase service credentials remain server-side.

### Endpoint contract

All endpoints are under `/api/v1/auth/tv-pairing/`. Requests use POST and JSON (maximum 2 KiB). Responses are private/no-store. Never put a TV secret in a URL, logs, analytics, or a QR code.

| Operation | Authority/input | Response |
| --- | --- | --- |
| `start` | No session; `target: ipk\|browser`, `label` (1–60 characters) | ID, private device secret, display code, expiry, 5-second interval, verification URL |
| `status` | ID + device secret | pending/approved/cancelled/expired/unavailable; never account identity or tokens |
| `cancel` | ID + device secret | Cancel request, including an existing approval |
| `lookup` | Same-origin phone cookie session + code | TV label/type/state/expiry for the confirmation screen |
| `approve` | Same-origin phone cookie session + code + `confirm: true` | Atomic approval for the authenticated account; posted account IDs are ignored |
| `redeem` | Not implemented in phase 1 | 501 without consuming/mutating an approval |

Only `start`, `status`, and `cancel` allow opaque `Origin: null`, without credentialed CORS. The public proxy exemption is not authentication: phone operations independently revalidate the current Supabase user and Novi access. Phone cookies are never used to authorize device operations. Server ID is taken from deployment configuration, never from request JSON.

Creation is limited to five requests per peer per five-minute bucket and 1,000 live requests per server. Lookup/approval share a 30-attempt per-peer five-minute bucket. Peers are HMAC hashed. Existing edge request limits also apply; clients must honor `Retry-After`. Fresh starts remove at most 100 sufficiently expired pairing rows and 100 old limit rows for their server; stale records are always logically expired even if no cleanup runs. This adds no background polling or maintenance job.

The planned QR URL is `/tv/connect#code=XXXX-XXXX`: the fragment keeps the human code out of HTTP access logs. The TV's independent secret stays on the TV. The `/tv/connect` page arrives in phase 2; leave the feature disabled while it is absent.

## Phase 2: shared TV and phone screens

- [ ] Add QR code, backup code, waiting/expired/cancel/regenerate states to TV login.
- [ ] Build `/tv/connect` with sign-in return, TV label/code confirmation, approval and cancellation outcomes.
- [ ] Poll only while the login screen is visible; honor interval/backoff and stop on expiry/navigation.
- [ ] Reuse the shared TV client for both IPK and browser, keeping password login available.

## Phase 3: independent sessions and acceptance

- [ ] Design atomic redemption/issuance with bounded retries, preventing duplicate sessions and unusable consumed approvals after issuance failure.
- [ ] Revalidate approving account/access and preserve applicable auth/MFA policies at exchange time.
- [ ] Issue a new TV Supabase session; never copy the phone's refresh token.
- [ ] IPK: deliver only to the TV holding the private secret and persist via existing TV token storage.
- [ ] Browser: establish normal same-origin cookie session, bind exchange to its initiating browser and target, and reopen shared TV UI.
- [ ] Test parallel redemption, stale tabs, target swaps, expiry, replay, cancellation races, service outages and session renewal.
- [ ] Review/apply the shared-database migration manually, enable preview deliberately, and verify on the LG TV and phone before production.

Validation: `node --test tests/tv-pairing.test.mjs tests/request-security.test.mjs`, TypeScript/ESLint, and cloud build/runtime checks. Tests use local PGlite plus fake requests and do not apply SQL to Supabase.
