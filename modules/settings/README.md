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

## System Settings workspace

`/settings` is for server administrators; personal streaming preferences remain
on `/account`. General / Overview combines dependency readiness with account,
metadata/cache and subtitle configuration. A configured credential is not reported
as a successful live provider probe.

Diagnostics / Logs combines the existing activity, playback-session and transcode
feeds into normalized records with original timestamps, severity, source and IDs.
Session and transcode rows show their latest state, not a complete event history.
The panel reads up to 200 activity events, 200 sessions and 100 jobs, newest first.
Search and source/severity filters apply together; each row expands to structured
JSON. Current runtime metrics appear above the records.

Automatic refresh runs every 15 seconds only while Logs is selected and the page
is visible. Pause stops automatic updates; Refresh remains available. A failed
feed keeps its previous records and displays an explicit warning. No extra log
retention or database migration is introduced. Legacy section hashes for metadata,
subtitles and system health select Overview; activity and playback-runtime select
Logs. Hidden configuration panes stay mounted to preserve unsaved edits.

TorBox delivery is configured in Providers / TorBox with an administrator-only
setting, enabled by default. The control includes expandable bandwidth and
credential information, explicit Save and unsaved state. The dedicated TorBox
settings key is a nonsecret boolean and does not affect credentials, other playback
settings or active streams. See `modules/torbox/playback-settings.ts` and
`docs/playback/torbox-direct-connect.md` for enforcement and session behavior.
