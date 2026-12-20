# SyncPill

A status pill with a dot and a word, used for sync state, task state and anything with a small fixed set of values.

- **In sync** `success` · **Overlap** `warning` · **Conflict** `danger` · **In review** `info` · neutral states (behind main, stale) in `orx-pill--neutral`.
- The word is required; add a count after a middle dot when it helps ("Overlap · 2 files").
- In the project header it summarizes every active branch: the worst state wins.
- Clicking it opens the sync drawer with the exact files and the other person's task.
- Wrap live pills in `aria-live="polite"` so changes are announced.
