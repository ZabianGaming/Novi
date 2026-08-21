# Sonarr / Radarr request module

Routes series requests to Sonarr and movie requests to Radarr through their v3
APIs. Credentials, root-folder paths, and quality-profile choices remain
server-side. Private connector addresses require an explicit administrator
allowlist setting.

- Series identity: TVDB ID
- Movie identity: TMDB ID
- API: `POST /api/v1/requests`, `GET /api/v1/requests/health`
- Failure behavior: a failed provider does not affect other Novi modules
