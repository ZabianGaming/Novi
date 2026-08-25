# Search profiles

This feature ranks viable torrent results for Watch Now without excluding them. Each profile has a quality preference and a smaller-file preference, both from 0–100. Compatibility and availability remain part of the score, and a lone viable release is always selected regardless of profile settings.

Anime adds one hard tier before those soft scores: Dual Audio and English-audio releases always rank above Japanese-audio releases. Japanese audio remains immediately usable with Novi's English subtitle pipeline. Retained anime carrying Japanese audio is periodically reconsidered for a Dual/English replacement.

Admins can edit the built-in Compact, Balanced, and Cinema profiles and assign one default to each server user through Settings. The acquisition module resolves that user's profile only when an indexer search is required; local files and matching TorBox downloads remain higher-priority sources.

The feature owns `/api/v1/profiles/search`, `search_profiles`, and `user_search_profiles`. It can be removed from the registry and acquisition dependency without changing indexer provider implementations.
