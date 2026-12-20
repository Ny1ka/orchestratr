# QueueStack

The merge queue as a stack of cards: the task merging now on top, the ones waiting peeking out behind it.

- The top card shows the task, its position, branch and owner, a three-step bar (Rebase, Checks, Merge) and how many are waiting.
- Up to two ghost cards show behind; with an empty queue the stack becomes one card reading "Queue is empty".
- Steps fill with `progress-fill`. A failed check turns the card's step bar `danger` and adds a "Bounced to <owner>" line.
- Clicking opens the queue drawer listing every entry in order.
