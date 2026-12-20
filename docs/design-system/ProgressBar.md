# ProgressBar

A thin bar showing how much of a phase, task set or project is done; it always has a label and a number beside it.

- Track is `track`, fill is `progress-fill`, corners `radius-pill`.
- `size-bar` (6px) on cards, `orx-progress--lg` at `size-bar-lg` (10px) for the overall bar only.
- The number sits right, in mono, tabular. Never show a bar without its percentage.
- The fill animates once on load and on change; reduced motion shows it instantly.
- Give the wrapper `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"` and `aria-label`.

Progress is computed, never typed: tasks count 0 (Backlog, Ready), 0.5 (In progress), 0.8 (In review), 1 (Done). Show that rule in the tooltip.
