import type { ModuleManifest } from "../types";

export const audiobookManifest: ModuleManifest = {
  moduleId: "audiobooks",
  name: "Audiobooks",
  version: "0.1.0",
  description: "Book metadata, author discovery, follows, ordered multi-file imports, bookmarks, and synchronized audio playback.",
  dependencies: ["core", "accounts", "playback", "library-local", "search-indexers", "acquisition-torbox"],
  featureFlags: ["audiobooks.catalog", "audiobooks.authors", "audiobooks.follows", "audiobooks.acquisition", "audiobooks.multi-file", "audiobooks.chapters", "audiobooks.progress", "audiobooks.bookmarks", "audiobooks.player"],
  apiNamespaces: ["/api/v1/audiobooks"],
  permissions: ["audiobooks:browse", "audiobooks:request", "audiobooks:play", "audiobooks:progress-own"],
  commands: ["FollowAuthor", "RequestAudiobook", "ImportAudiobook", "RecordListeningProgress", "CreateAudiobookBookmark"],
  events: { publishes: ["AudiobookRequested.v1", "AuthorFollowed.v1", "ListeningProgressed.v1"], consumes: ["ArtifactReady.v1"] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
