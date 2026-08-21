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
