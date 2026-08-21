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

  Scenario: A user browses the real catalog
    Given TheTVDB credentials are configured
    When the content browser is opened
    Then Trending and New rails contain normalized TheTVDB movies and series
    And selecting a card opens full title details
    And no sample or invented title is displayed

  Scenario: A device has no watch history
    Given a user has not watched a title on the device
    When the For You rail is shown
    Then Novi explains how recommendations will be created
    And does not invent personalized recommendations

  Scenario: A series episode is requested
    Given a TheTVDB series detail page is open
    When the user requests a season or episode
    Then the structured request is retained on the device
    And Novi attempts an indexer search for that exact scope

  Scenario: A catalog title has a ready TorBox file
    Given TorBox reports a ready streamable file whose name matches the title
    When the title detail page is opened
    Then Watch Now links to Novi's private range proxy
    And the click is added to device-local watch history

  Scenario: Native indexer adapters are ready without a bridge
    Given the indexer search module is installed
    And no custom provider endpoints are configured
    When the provider catalog is opened
    Then the seven selected native adapters are enabled
    And generic Torznab and Newznab templates are available
    And Prowlarr, Jackett, NZBHydra2, and Cardigann compatibility entries are labeled by support level
    And federated search reports each provider outcome independently

  Scenario: One indexer fails during federated search
    Given multiple enabled indexers
    When one indexer times out
    Then results from healthy indexers are returned
    And the failed provider is identified without exposing its credentials

  Scenario: An administrator selects indexers from the web manager
    Given the built-in indexer catalog is available
    When the administrator enables or disables an indexer
    Then native selections and encrypted custom credentials are retained server-side
    And catalog-only custom selections remain visibly disconnected until a bridge endpoint is configured

  Scenario: Watch Now acquires a missing title
    Given TorBox and at least one native or Torznab indexer are enabled
    And the title is not already ready in TorBox
    When the user presses Watch Now
    Then Novi searches enabled indexers and selects a downloadable torrent candidate
    And submits the server-only source to TorBox without exposing it to the browser
    And opens the Novi player after TorBox reports a ready streamable file

  Scenario: Request retains content in the library
    Given durable request and library storage are configured
    When the user requests a movie, series, season, or episode
    Then Novi persists the acquisition before submitting it
    And copies the ready TorBox file into configured library storage
    And reports Stored only after the copy succeeds

  Scenario: A magnet is submitted to TorBox
    Given TORBOX_API_KEY is configured
    When an administrator submits a valid magnet URI
    Then Novi creates a TorBox acquisition job server-side
    And neither the API key nor magnet URI is returned in the response

  Scenario: A ready TorBox file is streamed before local import
    Given TorBox reports the selected media file is ready
    When a player requests a byte range through Novi
    Then Novi obtains a short-lived provider link server-side
    And proxies the requested bytes without exposing the provider link or token
    And future playback can switch to the local asset after verified import
