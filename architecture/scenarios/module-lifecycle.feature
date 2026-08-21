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
