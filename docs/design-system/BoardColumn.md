# BoardColumn

A Kanban column with an uppercase header and a count; the board has five: Backlog, Ready, In progress, In review, Done.

- Header in `label` style with the count right-aligned in mono.
- Columns are 272px wide with `space-3` between cards and `space-4` between columns. No column background; the cards carry the surface.
- Done collapses to the 10 most recent cards with a "Show all" link.
- An empty column shows one muted line ("Nothing in review"), not an illustration.
