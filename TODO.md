# Novi TODO

Research backlog added 2026-10-28. Priorities and broader acceptance checks live
in [MASTER_GOALS.md](MASTER_GOALS.md#7-provider-costs-hosted-usage-and-cache-durability).
These items are pending investigation; no plan downgrade or cache automation is
approved by this list.

- [ ] **Determine the lowest TorBox plan that supports Novi's actual playback.**
  Compare the current top plan with the proposed $3/month plan using current
  official pricing/API documentation and representative playback tests. Include
  cached torrents, season packs, simultaneous viewers and the provider HLS/browser
  conversion used for MKV/AVI playback on iPhone. Identify any features Novi uses
  that require Pro. Record the lowest working plan, limitations and evidence
  before recommending a downgrade; do not change the subscription during research.

- [ ] **Verify a month of multi-user usage against Supabase and Cloudflare free
  allowances.** Define a realistic household size and viewing pattern, establish
  a baseline, then compare a representative 30-day measurement with current
  official limits and the account's actual plans. Separate measured results from
  projections. Include production plus preview/shared-project usage, daily request
  peaks and CPU limits, Supabase egress/storage/auth/database activity, and any
  paid or metered services in use. Explain media delivery versus application/API
  traffic and document headroom, bottlenecks and likely monthly cost. Use the
  [earlier usage snapshot](docs/cloud-usage-2026-10-27.md) as context, not proof of
  a month's capacity.

- [ ] **Research and test whether known-good TorBox sources can stay cached by
  refreshing account downloads.** Distinguish account torrent retention, shared
  provider cache eviction and expiring playback links. Verify which supported
  actions, if any, extend retention and whether behavior differs by plan. Test a
  small agreed sample over the documented expiry period, recording source/file
  IDs, cache availability, timestamps and successful replay; check whether the
  same source can play without another indexer search. Report any refresh cost,
  rate limits and failure modes. Treat permanent retention as unproven unless
  explicitly guaranteed by the provider; propose revalidation and fallback when
  a retained source disappears. Do not implement recurring refresh jobs yet.


## Playback implementation backlog

- [ ] **Try supported TorBox conversion before replacing an incompatible source.**
  Planned on `codex/torbox-transcoding-fallback`. First verify actual provider
  output controls; then add consistent route selection and bounded same-file
  recovery without weakening media matching or device isolation. See the
  [implementation plan](docs/torbox-transcoding-fallback-plan.md). No runtime
  changes or live conversion experiment are included in the planning revision.
