# User accounts

This module owns Novi's user identity boundary. Supabase provides cookie-based
sessions. `NOVI_OWNER_EMAIL` identifies the server owner; every other user must
be invited by that owner and receive server-only `app_metadata` matching
`NOVI_SERVER_ID`. User-editable metadata is never trusted for authorization.

When Supabase is not fully configured, Novi retains its local Owner profile for
development. Required production settings are `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `NOVI_OWNER_EMAIL`.
`NOVI_PUBLIC_URL` controls invitation callbacks and must also be allowlisted in
the Supabase Auth redirect configuration.

One-time enrollment uses `NOVI_SERVER_ACCESS_CODE`. A new user submits that
code, the server URL, and an email at `/join`. Novi validates the code only on
the server, grants this server's identity in Supabase `app_metadata`, generates
a one-time Supabase password link, and delivers it through Resend. The code is
never stored in Supabase or returned to a client. Existing authorized users
sign in with email and password without the code.

Set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Resend's test sender can only
email the Resend account owner; arbitrary household users require a sender on a
verified Resend domain. Owners can list server-authorized users in Settings.
