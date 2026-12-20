# Button

Pill-shaped buttons start actions; at most one primary button per view, for the action the screen is for.

- **Primary** (`orx-btn orx-btn--primary`): `signal` fill, `on-signal` text. "New task", "Create project", "Approve merge".
- **Secondary** (`orx-btn`): `surface` with a `border-strong` edge. Most actions, and dropdown triggers with a chevron.
- **Ghost** (`orx-btn orx-btn--ghost`): text-muted, no edge. Inline and toolbar actions.
- **Icon button** (`orx-iconbtn`): a circle the size of `size-control`, for search, open and more. Always has an `aria-label` and a tooltip.
- **Disabled**: `text-faint`, never hidden. Pair it with a tooltip saying why.
- Inside the spotlight panel, buttons switch to outlines in `spotlight-line` automatically.

Labels are verb first, sentence case, two or three words. Corners are `radius-pill`.
