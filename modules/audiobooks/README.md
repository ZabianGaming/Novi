# Audiobooks

Owns Open Library work/author metadata, author follows, book-scoped progress, bookmarks, ordered audio assets, acquisition state, and the audio-first player contract. Open Library is a cached, zero-key baseline; set `OPENLIBRARY_CONTACT_EMAIL` to identify the server's low-volume requests.

Acquisition consumes Novi's generic, administrator-configured search-provider contract and TorBox adapter. It does not ship or depend on a scraper for any piracy site. A lawful site-specific connector can be installed later behind the connector-egress boundary described in the product spec; a connector may return a magnet or info-hash-derived magnet through the same normalized provider result contract.

Supported imports are M4B, M4A, MP3, AAC, FLAC, OGG, and Opus. Multi-file releases import one file at a time into an `Author - Book` folder with zero-padded ordering. Embedded FFprobe chapters are retained. Progress keys use the Open Library work ID so file renames and verified edition upgrades do not erase a listener's place.
