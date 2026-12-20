# ClaimRow

One active claim in the "In motion" panel: who, which task, which agent and branch, for how long, and its sync state.

- Avatar with presence on the left, sync pill on the right, task and branch in the middle.
- Rows are separated by hairline `border` lines inside one card.
- Sorted worst state first (Conflict, Overlap, then In sync), then by longest running.
- A claim with no heartbeat for 24 hours shows a neutral "Stale" pill and a Release action for its owner.
