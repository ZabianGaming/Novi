# Core module

Owns the module registry and shared lifecycle vocabulary. It publishes capability and health information but owns no media-provider or playback state.

- Depends on: nothing
- Commands: `EnableModule`, `DisableModule`
- Publishes: `ModuleStateChanged.v1`
- Failure behavior: Novi cannot start when core registration fails
- Local checks: `npm test`
