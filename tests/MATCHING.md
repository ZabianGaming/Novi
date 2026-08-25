# Matching contract suite

Run the fast content and subtitle sanity checks with:

```sh
npm run test:matching
```

The command is intentionally offline. It reads sanitized provider-shaped data
from `tests/fixtures/matching-contracts.json`, then runs a broader deterministic
matrix of title shapes, languages, payloads, episodes, release groups, profile
extremes, and shuffled provider ordering. Both layers call the same pure
selectors used by acquisition and SubDL and never contact an indexer, TorBox, or
a subtitle provider. It is safe to run repeatedly while tuning matching weights.

Each release case records a request, search profile, candidate list, and expected
selection. Each subtitle case records the actual video release identity, provider
candidates, and the subtitle expected to match that cut. Add a regression case
whenever a real title exposes a new ambiguity; keep credentials, signed URLs,
magnet hashes, and downloaded subtitle text out of the fixture.

## Live simulation

Run a real, read-only indexer simulation with:

```sh
npm run test:matching:live
```

This polls only the providers named by each scenario, passes their current results
through the production eligibility and profile selectors, prints the chosen file,
and writes a sanitized decision report to `.novi/matching-simulations/latest.json`.
It never resolves a torrent link, creates a TorBox job, or downloads media.

Responses are cached for 24 hours, making repeated runs provider-safe. Force a new
poll with `NOVI_LIVE_MATCHING_REFRESH=1 npm run test:matching:live`. Set
`NOVI_LIVE_MATCHING_REQUIRE_ALL=1` when provider outages or empty result sets
should fail the run instead of being reported as inconclusive.
