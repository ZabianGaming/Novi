# User accounts

This module owns Novi's user identity boundary. Supabase provides cookie-based
sessions. `NOVI_OWNER_EMAIL` identifies the server owner; every other user must
be invited by that owner and receive server-only `app_metadata` matching
`NOVI_SERVER_ID`. User-editable metadata is never trusted for authorization.

Preview and production share one Supabase project, so an account belongs to one
server (`novi_server_id`). To let a member of one server also use another, such
as a tester on preview, add that server's ID to the server-only array
`novi_additional_server_ids` in their `app_metadata`. `novi_access: true` is
still required, so revoking it removes access everywhere, and the role
(`novi_role`) is shared. Household play counts on the additional server do not
include that account.

Accounts created directly in this dedicated Supabase project can receive ordinary
member access on their next Novi sign-in. The server validates the signed-in
identity, requires a confirmed email/non-anonymous user, checks live Supabase Auth
settings for `disable_signup: true`, then stamps server-only access metadata and
refreshes the session before navigating. No SQL trigger or manual grant is needed.
Existing grants/roles remain; explicit denials and other-server assignments are
not automatically replaced. Failures show an error on the sign-in page.

Emails sent from the Supabase dashboard return to the Site URL root rather than
`/auth/callback`. `app/email-link-redirect.tsx`, in the root layout, forwards those
invitation, recovery and error links to the callback, which leads to
`/account/setup`. The Site URL must therefore be the production Novi origin.

Keep **Allow new users to sign up** disabled in Supabase. Novi's server code only
protects Novi enrollment, not the public Supabase signup API. Code enrollment still
uses admin invitations and works with public signup disabled. Automatic access is
a policy for all confirmed, unassigned accounts in this project, not a way to
detect Dashboard creation: historical public signups would also qualify. Review
old accounts before adopting this policy; use a dedicated project for one server.
Re-enabling public signup stops new automatic grants; it does not revoke existing
grants. Automatic access always starts with the member role.

When Supabase is not fully configured, Novi blocks server access. Required
settings are `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `NOVI_OWNER_EMAIL`.
Invitation links use the address the invitation was sent from, falling back to
`NOVI_PUBLIC_URL`. They do not depend on Supabase's redirect configuration.

Protected APIs return 503; pages redirect to the setup message at `/login`.
This lock also precedes worker/playback and signed-download exceptions. The
public offline player can still open an already-saved local file; it grants no
server access. Restore the configuration in `.env.local` or the persisted
server settings, preserving `NOVI_SERVER_ID` and encryption keys, then restart.
The existing database/accounts are not reset by a configuration failure.

`NOVI_AUTH_DISABLED_FOR_TESTS=1` is reserved for the automated test harness. It
explicitly enables a synthetic local owner and must never be set on a hosted
server. There is no implicit development/local-owner mode in normal operation.

One-time enrollment uses `NOVI_SERVER_ACCESS_CODE`. A new user submits that
code, the server URL, and an email at `/join`. Novi validates the code only on
the server, grants this server's identity in Supabase `app_metadata`, and emails
a setup link through Resend. The code is
never stored in Supabase or returned to a client. Existing authorized users
sign in with email and password without the code.

Setup links (`setup-link.ts`, `/join/setup`) belong to one account. Only a hash
of the link's secret is stored, in the server-only `novi_setup` metadata, with its
kind and expiry. Viewing a link consumes nothing; `POST /api/v1/auth/setup` saves
the password, confirms the email and removes `novi_setup` in one update. A new
link replaces the previous one. `invite` links last 7 days and `reset` links, sent
to accounts already in use, last 24 hours. Existing roles and home servers are
kept; a member of another server gains this one in `novi_additional_server_ids`.
An account whose access was revoked is granted member access again.

Set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Resend's test sender can only
email the Resend account owner; arbitrary household users require a sender on a
verified Resend domain. Owners can list server-authorized users in Settings.
