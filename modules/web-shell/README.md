# Web shell module

Owns cinematic navigation, browse rails, title presentation, device-local watch history, and capability-aware entry points. It does not own provider credentials, acquisition, or server-side catalog state.

- Depends on: `core`
- Consumes: `ModuleStateChanged.v1`
- Feature flags: `web.browse`, `web.title-details`, `web.device-recommendations`
- Failure behavior: API and background modules remain available if the web shell is unavailable
- Local checks: `npm test`
