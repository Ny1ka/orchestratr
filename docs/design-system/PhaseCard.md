# PhaseCard

One phase of the project with its progress, task count and target date; phase cards sit in a row in phase order.

- Three lines only: name and percentage, the bar, then task count and date.
- **Current** (`orx-phase--current`): `signal-soft` tint and a `progress-fill` edge. Exactly one per project.
- **Done** (`orx-phase--done`): percentage in `success`, date reads "Done <date>".
- **Upcoming** (`orx-phase--upcoming`): no fill behind it, name and number in `text-muted`.
- Clicking a card filters the board to that phase.
- An overdue phase shows its date in `warning` with the word "Overdue", never color alone.
