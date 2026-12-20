# VersionTag

A small mono chip for versions and file areas.

- **Latest version** (`orx-tag--latest`): `progress-fill` edge and `signal-text` text. Only the current version.
- **Older version** (`orx-tag`): plain border.
- **File area** (`orx-tag--area`): area name or glob in `text-muted`, used on task cards and claims.
- Versions come from git tags and always keep their `v` prefix.
- The title block shows the latest version as this chip beside the sync pill; older versions appear in lists and the Versions view.
