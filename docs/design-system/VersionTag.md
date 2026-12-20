# VersionTag

A small mono chip for versions and file areas.

- **Latest version** (`orx-tag--latest`): `progress-fill` edge and `signal-text` text. Only the current version.
- **Older version** (`orx-tag`): plain border.
- **File area** (`orx-tag--area`): area name or glob in `text-muted`, used on task cards and claims.
- Versions come from git tags and always keep their `v` prefix.
- The project header shows the current version large in `metric-lg`; this chip is for lists, cards and the activity feed.
