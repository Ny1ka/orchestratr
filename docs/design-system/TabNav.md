# TabNav

The top bar: logo on the left, the project's views as pill tabs in the center, people and actions on the right. It replaces a sidebar so boards and timelines get the full width.

- Tabs: Home, Board, Timeline, Versions, People. Settings lives behind the project menu, not in the tabs.
- The active tab is an `inverse` pill (`aria-current="page"`); the rest are `text-muted` and turn `text` on hover.
- A count after a tab name is mono and only appears when it helps (open tasks on Board, people on People).
- Height is `size-nav`; tabs are `size-tab`. The bar is not sticky on the project home and is sticky on Board and Timeline.
- Below 900px wide, the tabs scroll sideways; they never collapse into a hamburger menu.
