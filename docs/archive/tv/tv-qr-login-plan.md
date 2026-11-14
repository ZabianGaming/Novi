# TV QR sign-in implementation

QR login is a new feature on `codex/tv-qr-login`, separate from the completed TV UI work. Both TV clients display a QR code automatically beside the password form. A phone scans the code, opens login if needed, and automatically connects the requesting TV after authentication. Per the owner's 2026-11-06 request, the phone no longer has separate code-verification or approval screens. Existing email/password sign-in remains available.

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
| `capabilities` (GET) | No session/storage access | Whether the feature is enabled; disabled TV panels remain hidden |
| `start` | No session; `target: ipk\|browser`, `label` (1–60 characters) | ID, private device secret, display code, expiry, 5-second interval, verification URL |
| `status` | ID + device secret | pending/approved/completed/failed/cancelled/expired/unavailable; never account identity or tokens |
| `cancel` | ID + device secret | Cancel before exchange starts; cannot interrupt preparing/ready/verifying/completed |
| `lookup` | Same-origin phone cookie session + code | TV label/type/state/expiry for the confirmation screen |
| `approve` | Same-origin phone cookie session + code + `confirm: true` | Atomic approval for the authenticated account; posted account IDs are ignored |
| `decline` | Same-origin phone cookie session + code | Cancel a pending request; cannot revoke an existing approval |
| `redeem` | ID + device secret + target; browser also requires its binding cookie and same origin | IPK receives a single-use grant; browser receives session cookies; pending/busy retries do not issue again |
| `ack` | Same device/target/browser binding | Erase the saved encrypted grant after successful client sign-in |

The read-only capability check and IPK `start`, `status`, `cancel`, `redeem`, and `ack` allow opaque `Origin: null`, without credentialed CORS. Browser starts/exchanges require same origin and a separate Secure, HttpOnly, SameSite=Strict host-only binding cookie. The public proxy exemption is not authentication: phone operations independently revalidate the current Supabase user and Novi access. Phone cookies never authorize an IPK exchange. Server ID is taken from deployment configuration, never from request JSON.

Creation is limited to five requests per peer per five-minute bucket and 1,000 live requests per server. Lookup/approval share a 30-attempt per-peer five-minute bucket. Peers are HMAC hashed. Existing edge request limits also apply; clients must honor `Retry-After`. Fresh starts remove at most 100 sufficiently expired pairing rows and 100 old limit rows for their server; stale records are always logically expired even if no cleanup runs. This adds no background polling or maintenance job.

The QR URL is `/tv/connect#code=XXXX-XXXX`: the fragment keeps the human code out of HTTP access logs. The TV's independent secret stays on the TV. The phone page captures and removes the fragment, remembers only the human code in session storage for sign-in return, and sends no code in the login URL. Blocked storage falls back to manual entry.

## Phase 2: shared TV and phone screens

- [x] Add QR code, backup code, waiting/expired/cancel/regenerate states to TV login.
- [x] Build `/tv/connect` with sign-in return, TV label/code confirmation, approval and cancellation outcomes.
- [x] Poll only while the login screen is visible; honor interval/backoff and stop on expiry/navigation.
- [x] Reuse the shared TV client for both IPK and browser, keeping password login available.

Phase 2 uses `installer/webos/standalone/pairing.js` and `pairing.css` for both delivery targets, with pinned `qrcode-generator` 2.0.4 bundled locally. The IPK includes the encoder license and notices. Browser assets use the same encoder/source. New standalone test build: **0.6.18**. Nothing is sent to an external QR service.

The phone's lookup/approval/decline calls include the displayed account ID, checked against the current cookie identity to prevent stale-tab account changes. `decline` is included in the still-unapplied phase-1 migration. Review/apply the final migration once in phase 3, not an older copy.

QR sign-in remains disabled on hosted preview until session exchange is implemented. Capability checks do not create pairing rows or start polling. The backend approves but does not issue sessions in this phase. Automated UI-state, phone interaction, PostgreSQL and compiled-route checks pass; real phone/TV layout and scan acceptance remain in phase 3. The local browser visual fixture was blocked by browser URL policy and was not used as visual verification.

## Phase 3: independent sessions and acceptance

- [x] Fence issuance atomically with bounded retries; require fresh approval after ambiguous consumption instead of minting again.
- [x] Revalidate approving account/access and fail closed on verified MFA factors or an unavailable security check.
- [x] Issue a new TV Supabase session; never copy the phone's refresh token.
- [x] IPK: deliver only to the TV holding the private secret and persist via existing TV token storage.
- [x] Browser: establish normal same-origin cookie session, bind exchange to its initiating browser and target, and reopen shared TV UI.
- [x] Test parallel redemption, stale accounts, target swaps, expiry, replay, cancellation races, outages and existing session renewal behavior locally.
- [ ] Review/apply the shared-database migration manually, enable preview deliberately, and verify on the LG TV and phone before production.

Validation: `node --test tests/tv-pairing.test.mjs tests/tv-pairing-ui.test.mjs tests/request-security.test.mjs`, TypeScript/ESLint, and cloud build/runtime checks. Tests use local PGlite plus fake requests and do not apply SQL to Supabase.

Phase 3 implementation (2026-11-06) adds `novi_tv_pairing_exchange` and standalone **0.6.19**. A row lock claims an approval once. An isolated admin client rechecks the approving UID, confirmed email, server entitlement, ban status and MFA factors, then generates one single-use email token hash without sending email. AES-256-GCM encrypts this grant with `NOVI_CONFIG_ENCRYPTION_KEY` (at least 32 characters), authenticated against server/pairing/target/UID. Pairing rows never contain plaintext grants or reusable Supabase access/refresh tokens.

Retries can deliver the same persisted IPK grant until expiry/acknowledgement; Supabase verifies it at most once. The IPK checks both the Supabase UID and Novi's authenticated identity endpoint before saving the newly issued refresh token. The website consumes the OTP on the server and stages cookie writes until the returned UID matches. A per-browser secret binds this flow independently of the QR code. QR and password authentication are serialized in the same login screen. Normal browser cookies remain shared between tabs, so signing into a different account in another tab changes that browser's account as usual.

A crashed preparation is not taken over: after 30 seconds it fails and requires a new approved code. A lost browser response is recoverable when matching session cookies reached the browser; an OTP consumed without a delivered session requires fresh approval. This deliberately favors a new phone confirmation over issuing duplicate sessions. Accounts with verified MFA factors cannot use this initial QR implementation. Existing password login remains available; this change does not implement MFA step-up. Expired grants are inaccessible and cleared on exchange; bounded row cleanup still runs on new starts.

### Manual activation and TV acceptance (pending)

Activation update, 2026-11-06: the owner reports both migrations ran without errors. Preview's `NOVI_TV_PAIRING_ENABLED=true` was enabled in Cloudflare, its existing encryption key was confirmed present, and a live IPK start/cancel probe passed. Production remains unchanged. Full phone/TV exchange and restart acceptance remain pending. The checklist below records the original activation sequence; do not reapply SQL just to test the UI.

1. Review and manually apply **both** `202611050001_tv_pairing.sql` and `202611050002_tv_pairing_exchange.sql`, in that order. These affect the shared database immediately. No live SQL was run during implementation.
2. Verify the preview Worker's existing Supabase configuration and `NOVI_CONFIG_ENCRYPTION_KEY`; preserve production identity/secrets. Deliberately set `NOVI_TV_PAIRING_ENABLED=true` on **preview only** after schema review. It remains disabled in this delivery.
3. Install `dist-webos/standalone/org.novi.tv.standalone_0.6.19_all.ipk`. Test phone approval from signed-in and signed-out phones, IPK restart/session restore, cancellation, expiry, and wrong-account rejection. Repeat in the LG browser and verify `/tv/app` opens with the correct account.
4. Test temporarily losing connectivity during approval/exchange, signing out independently on TV/phone, and upgrading the IPK without losing its saved TV session. A consumed OTP without a saved session should request a new code, never silently issue another session.
5. Keep the feature disabled in production until this acceptance passes. Roll back availability by setting the feature flag false; do not drop the shared tables as a routine rollback. Do not publish grants/device secrets in diagnostics.

### Streamlined flow, standalone 0.6.20

The shared controller automatically starts one pairing when the enabled login panel appears, with duplicate-start guards and no extra request during rerenders. A signed-out phone remembers the human code in short-lived session storage, removes it from the URL fragment, and navigates directly to `/login?returnTo=%2Ftv%2Fconnect`. On return—or immediately when already signed in—the phone posts approval using the current account identity. Login copy explains that signing in connects the TV automatically. The final phone status confirms that the TV will sign in automatically; no additional confirmation page/action is required.

Manual code entry and a sign-in link remain as fallback when storage is blocked. Failed requests retain a retry path; expired codes cannot approve, and changed phone accounts still fail the server's identity check. Existing device-secret, browser-cookie-binding, one-time grant, MFA, and exchange-fencing protections are unchanged. This intentionally removes the previous human matching-code confirmation, so scanning a QR code for this feature now authorizes connecting that TV with the phone's Novi account.

### TV login feedback, standalone 0.6.21

The idle QR panel has no waiting caption or cancel button. Leaving login or switching to password authentication still cancels pending pairings, and expiry/errors expose a new-code action. QR/password columns use a 72px sibling margin rather than flex `gap`, which some older webOS engines ignore; narrow layouts use a vertical margin instead.

Phone approval switches the IPK to its existing authentication spinner and the TV website to a matching full-screen progress view. The controller keeps this state active between exchange retries, with an expiry timer running throughout issuance. Terminal errors/expiry restore the QR/password screen. Hiding these controls does not dispose the controller or interrupt its exchange; stale/cancelled responses remain fenced. Password submission also hides the IPK form while authenticating.

### Production rollout authorization, 2026-11-06

The owner reports the preview QR flow worked and has requested the production activation process. Merge `codex/tv-qr-login` into `main`, deploy through `npm run deploy:cloud -- production`, then enable `NOVI_TV_PAIRING_ENABLED` on Worker `novi`. The existing production encryption key and Supabase secrets were confirmed present by name without reading their values. Preserve those secrets and production's server identity; do not rerun the shared SQL migrations. The existing 0.6.23 production standalone IPK uses `https://novi.stream` and will discover the enabled backend after reopening login. GitHub IPK publication remains a separate action.

Verify both production hostnames' capabilities, the `novi.stream` phone/login pages, and creation/cancellation of a short-lived IPK pairing plus a cookie-bound browser pairing. These probes do not issue a user session; the owner should complete one real phone-to-TV sign-in and restart check after activation. Record deployment/upload and hosted smoke outcomes separately in the local release receipt and delivery response.

### Mobile login code handoff fix

The owner reported that production phone login returned to an empty TV-code field. The original handoff depended on session storage surviving the login round trip. The phone now navigates to `/login?returnTo=%2Ftv%2Fconnect#tv-code=XXXX-XXXX`; after successful authentication/access checks, login replaces that history entry with `/tv/connect#code=XXXX-XXXX`. The connection page captures/normalizes the fragment, fills its field and automatically approves using the authenticated account. Session storage remains a convenience rather than a requirement, including when it is blocked or cleared.

Only the short-lived human code travels in fragments, which are not included in HTTP requests/query strings. The independent device secret and Supabase credentials never enter these URLs. The database still enforces the original pairing expiry and current-account checks. Invalid fragment codes are ignored, and unrelated login destinations are unchanged. This supersedes earlier notes stating that the login URL contained no code at all; it now carries the code only in its fragment. The phone website change works with existing TV IPKs.
