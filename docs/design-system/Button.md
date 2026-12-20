# Button

Buttons start an action; at most one primary button per view, for the action the screen is for.

- **Primary** (`orx-btn orx-btn--primary`): `signal` fill, `on-signal` text. "Claim task", "Create project", "Approve merge".
- **Secondary** (`orx-btn`): `surface-raised` with a `border-strong` edge. Most actions.
- **Ghost** (`orx-btn orx-btn--ghost`): text-muted, no edge. Toolbar and inline actions.
- **Disabled**: `text-faint`, never hidden. Pair it with a tooltip saying why.

Labels are verb first, sentence case, two or three words. Height is `size-control`; corners `radius-sm`. Keyboard hints sit in an `orx-kbd` beside the label or in the tooltip.
