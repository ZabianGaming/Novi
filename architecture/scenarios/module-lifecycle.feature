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
