# System settings module

This module owns Novi's administrator-facing application configuration. Its
allowlist deliberately covers provider, metadata, subtitle, account, and
invitation values that can take effect in the web runtime. Every saved value is
AES-GCM encrypted using the machine-level `NOVI_CONFIG_ENCRYPTION_KEY`; secret
values are represented only by configured/unconfigured state in API responses.

Saved values override matching process environment values. Clearing an override
returns to the value present when the process started. The encryption key,
media-worker token, filesystem paths, executable paths, and process timing stay
at the machine/service boundary because they are needed before the web settings
module and separate media worker can start.
