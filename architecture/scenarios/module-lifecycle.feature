Feature: Independent module lifecycle
  Scenario: A disabled optional module is not advertised
    Given an optional module is installed
    When the module is disabled
    Then its jobs and UI entry points are inactive
    And GET /api/v1/capabilities does not advertise it
    And core browsing remains healthy

  Scenario: A module dependency is missing
    Given a module declares a dependency that is not installed
    When the module registry starts
    Then registration fails with the missing dependency identifier
    And no partial capability document is published

  Scenario: TheTVDB credentials are absent
    Given the TheTVDB metadata module is installed
    And TVDB_API_KEY is not configured
    When the capability document is requested
    Then the TheTVDB module is advertised as degraded
    And the web client shows setup instructions instead of sample titles
    And local core capabilities remain healthy

  Scenario: Indexer definitions are installed without active providers
    Given the indexer search module is installed
    And no authorized provider endpoints are configured
    When the provider catalog is opened
    Then native Torznab and Newznab templates are available
    And Prowlarr, Jackett, NZBHydra2, and Cardigann compatibility entries are labeled by support level
    And neither template contacts an external service
    And federated search reports that configuration is required

  Scenario: One indexer fails during federated search
    Given multiple enabled indexers
    When one indexer times out
    Then results from healthy indexers are returned
    And the failed provider is identified without exposing its credentials

  Scenario: An administrator selects indexers from the web manager
    Given the built-in indexer catalog is available
    When the administrator enables or disables an indexer
    Then the selection is retained as a device-local preference
    And catalog-only selections remain visibly disconnected until a bridge is configured

  Scenario: A series or movie is requested
    Given the matching Sonarr or Radarr provider is configured
    When an administrator submits a valid TVDB or TMDB identifier
    Then Novi adds and searches for the title through that provider
    And no provider credential is returned to the browser

  Scenario: A magnet is submitted to TorBox
    Given TORBOX_API_KEY is configured
    When an administrator submits a valid magnet URI
    Then Novi creates a TorBox acquisition job server-side
    And neither the API key nor magnet URI is returned in the response
