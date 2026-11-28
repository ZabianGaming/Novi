# Preview playback failures on November 26, 2026

The photo metadata places the Grey’s Anatomy error at 10:24:50 p.m. and the
A Knight of the Seven Kingdoms retry at 10:25:39 p.m. Eastern. Hosted activity,
error reports and search-cache records match both incidents on preview.

## Grey’s Anatomy S1E1

- Source selection failed at 10:24:28 and 10:24:36. Each attempt ran one discovery
  query and ended before checking any candidate in TorBox.
- The cache for the exact episode search recorded empty results from IsoHunt2,
  The Pirate Bay and TorrentDownloads. AudiobookBay also returned the expected
  empty result for a TV query. LimeTorrents returned one result for the spin-off
  *Grey’s Anatomy: The B Team*. The release identity check rejects that title for
  the requested series.
- Torrentio’s cache entry had zero stored results and a retry deadline of
  10:29:29. The five-minute offset from the initial search, together with the
  provider’s recorded rate-limit state, points to HTTP 429 during the first
  search and cooldown during the second. The raw response was unavailable.
- AnimeTosho’s entry for this query was in short backoff. It logged HTTP 530
  after three consecutive failed searches at 10:26:57. The retained record does
  not identify the status of its first failure.

The available results left Novi without an eligible release. The message on
screen omitted the provider failures, so it read like an ordinary search miss.

## A Knight of the Seven Kingdoms S1E1

- At 10:25:18 and 10:25:45, Novi selected the same ready TorBox account copy
  and file. The acquisition traces show zero discovery queries.
- TorBox’s link-creation endpoint returned HTTP 500 at 10:25:22 and 10:25:49.
  The second failure is 27 seconds after the first, earlier than the 61-second
  retry delay shown in the photo. The logs do not identify what initiated the
  second request or why TorBox returned 500.
- Neither episode produced a recorded playback session in the surrounding log
  window. Other titles started playback on preview shortly afterward.
