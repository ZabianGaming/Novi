# Card actions

- Replace top-right watchlist/playlist icon pairs with one three-dot trigger.
  Click/tap opens; hover does nothing. Escape, arrows, Home/End and outside dismissal
  work. Portal the menu outside clipped/scrolled/transformed cards; bound it to
  the viewport. Mount watchlist/playlist controls only while open.
- Resolve action relevance on opening and after mutations: show unwatch only for
  a started/completed title or targeted episode; hide mark-watched for completed
  targets (whole series requires all released main episodes). Show Continue
  removal only for a currently eligible, undismissed continuation, including a
  generated next episode. Reuse the home row resolver; no closed-card work/polling.
- Reuse the existing watchlist toggle and playlist dialog. Keep the picker mounted
  during its interaction, including focus return and native Escape.
- Mark watched/unwatched uses the existing progress/manual-history path. A
  continuation targets its episode; a general series card targets released main
  episodes (unwatch also clears known historical episode records). Batch at 500;
  pin the authenticated account and report failed saves.
- Remove from Continue Watching hides the whole title, including synthesized next
  episodes. Preserve progress, completion, history and coverage. A newer viewing
  timestamp restores it. Store up to 100 recent title/timestamp preferences in
  authenticated Supabase account metadata (`novi_continue_dismissals`), alongside
  the existing streaming preference approach; local test mode uses server_settings.
  No schema migration, scheduled polling or media operation is introduced.
- Seed SSR with owned dismissals and apply successful client changes immediately.
  API validates title and expected account; cache responses private/no-store.
- Verified real-component Chrome fixture at desktop/mobile widths: no closed-card
  or hover fetches, click/touch, contextual actions, keyboard focus/dismissal, playlist dialog survival,
  watchlist toggle, watched action, dismissal save and viewport bounds. Unit/API
  regressions cover scope, validation, persistence and preserved progress.
