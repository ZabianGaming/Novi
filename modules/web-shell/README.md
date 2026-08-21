# Web shell module

Owns responsive navigation, browse composition, design tokens, and capability-aware entry points. It does not own catalog, playback, or request data.

- Depends on: `core`
- Consumes: `ModuleStateChanged.v1`
- Feature flags: `web.home`, `web.module-status`
- Failure behavior: API and background modules remain available if the web shell is unavailable
- Local checks: `npm test`
