# Novi TV: manual acceptance checklist

Use the installed preview app and the same preview account on your phone:
<https://novi-cloud-preview.kellar-drew.workers.dev>. Reopen the TV app to load the
latest interface; this hosted update does not require a replacement IPK.

The engineering checks use sample services. These checks establish real remote
comfort, playback and cross-device behavior before a production release.

## 1. Layout and navigation

- [ ] From normal viewing distance, text and the focused item are easy to identify.
- [ ] Visit Home, Shows, Movies, Watchlist, Search and Settings with arrows/OK.
- [ ] Move along a long rail, open a title and press Back. The same title and scroll
  position should return. Move between arrows and the Magic Remote pointer; one
  activation should open a title once.
- [ ] Search, open a result and return. The query/page/result should remain.
  Up from the first result row reaches Search; Down returns to the result.

- [ ] Scroll to the final Home row and final episode. The selected card/control
  should retain breathing room above the TV’s bottom edge, with watched progress
  and labels still visible.
- [ ] From Home rows, Up enters Play/More info. Right from More info reaches
  carousel previous/next/pause. Down returns directly to the rows.
- [ ] Press featured Play for a movie and series. Check resume/next-episode choice,
  cancel one preparation, and ensure repeated OK never starts two players.
- [ ] Return to Home after watching a movie. Existing rows/artwork should appear
  while progress refreshes, without a whole-page black reload after playback.

## 2. Title and episode controls

- [ ] Open a movie and a series. Play/Resume, Start over and season/episode choices
  are clear. Try another season and return to a partially watched episode.
- [ ] Cancel one preparation with Back or Cancel. Preparation should stop and
  the page should remain usable; no second player should open.

## 3. Slim player controls

- [ ] Play a real title. Check the slim timeline and single bottom control row.
  The top bar keeps **Try another version** when supported by this source.
- [ ] Let controls hide. OK should reveal them without pausing. Hardware
  Play/Pause should act immediately. A focused icon should have a readable label.
- [ ] Test Back/Forward 10 seconds and timeline Left/Right. Hold a direction;
  the seek preview should accelerate and release should commit once.
- [ ] Open Audio and Captions. Open Settings > Quality / Info where available.
  Unsupported choices should be explained. Back returns through submenu, menu,
  hidden controls and finally the title page, in that order.
- [ ] If a copy needs replacement, use Try another version. It should keep focus
  while switching and resume near the previous position. There is no need to
  reject a healthy copy just to finish the other checks.
- [ ] With captions on, open Settings and choose **Try Another Subtitle**. The
  notice should name the new subtitle's release, captions should stay on, and
  playback should not pause. When none is left it says "No other subtitles
  found." and keeps the current captions.
- [ ] Watch an episode to its last minute, close the player with the X, then go
  Back to Home. Continue Watching should show the next episode (or, for a
  partly watched title, the new time left) without visiting another page.

## 4. Progress, suspension and relaunch

- [ ] Watch beyond the opening minute, pause and close the player. Resume should
  use the saved position and Continue Watching should refresh.
- [ ] Leave playback with the TV Home button. Return to Novi: playback should
  remain paused until you resume. Close/reopen Novi and check resume again.
- [ ] Open the same preview/account on your phone. Confirm the same movie or
  episode and approximately the same saved position. Repeat phone-to-TV once.
- [ ] At an episode's end, close playback and check that the next continuation is
  offered on the title/Home screen. Automatic next-episode playback is not added
  by this UI overhaul.

## 5. Recovery and account controls

- [ ] Open Sign out and cancel it. Focus should return to Sign out, keeping you
  signed in. From Home, Back should open Exit; Back again cancels the prompt.
- [ ] When convenient, check a fresh sign-in with the TV keyboard and an offline
  app start followed by Retry. These involve account/network setup, so they may
  be done separately from the main walkthrough.

## Report an issue

Record the screen/title, action, remote arrows or pointer, expected result and
what happened. For a focus problem, include where focus started and where it went.
For playback, note Play/Pause, seek direction/amount, stream-menu availability and
whether progress matched the other device.

Production merge/release remains pending owner acceptance.
