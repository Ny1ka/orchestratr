# TaskCard

One task on the board: title, its status line, and who is on it.

- Line 1: title in `title` style, two lines max, then ellipsis.
- Line 2: sync pill (only while claimed) and file-area chips.
- Line 3: branch in mono on the left; agent monogram, owner initials and time on the claim on the right. Unclaimed cards show phase and "Unassigned".
- **Selected** (`orx-task--selected`): `signal-soft` tint and `progress-fill` edge.
- Cards move themselves when an agent claims, opens a PR or merges. Dragging moves them too; keyboard: arrows to focus, Enter to open, M to move.
- Everything else (description, files touched, contract changes, commits) lives in the task drawer.
