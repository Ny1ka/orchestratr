# AvatarStack

The project's collaborators as a tight row of avatars with live presence dots; it sits at the right of the project header.

- Show up to three, then a "+N" avatar. Hovering lists everyone with role and current claim.
- A `success` dot (`data-live`) means the person or their agent checked in within the last 5 minutes.
- Initials on `surface-raised` until a GitHub avatar loads. Size `size-avatar`.
- Always pair with an Invite action for owners.
- Give the group an `aria-label` with counts ("5 collaborators, 2 online").
