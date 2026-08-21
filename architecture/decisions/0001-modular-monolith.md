# ADR 0001: Begin with a contract-first modular monolith

Status: Accepted

Novi starts as one deployable application whose features register through typed manifests. Modules may depend on public commands, events, APIs, and capability flags, but never another module's private state.

This keeps local operation simple while preserving seams for independently enabled features. Disabled modules are omitted from the public capability document. Degraded modules remain visible with an actionable health reason. A dependency must be installed before its consumer can register.

The first registered modules are `core` and `web-shell`. Future features add a manifest, architecture entry, owned contract files, and tests without editing consumer internals.
