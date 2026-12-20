# ProgressHero

The single largest element on the project home: overall progress as a number, a bar and one summary line.

- The number uses `metric-xl` (56px mono); the percent sign is smaller and `text-muted`.
- Label above in `label` style ("OVERALL PROGRESS"); summary below in `caption` with tasks done and in progress on the left, the phase position on the right.
- One per screen. Never put a second `metric-xl` number beside it.
- Overall progress is the weighted average of phase progress, using each phase's weight from project settings.
