# ProgressHero

The spotlight panel: overall progress as a big number, a delta, the overall bar and a bar chart of merges per day. It is the one dark, glowing panel on the project home, in both themes.

- The figure is `metric-xl` in light weight with its decimals and percent sign in `on-spotlight-muted` ("48" + ".6%").
- The delta chip says how much progress moved over the chosen period.
- The chart shows merges per day for the selected range (2, 8 or 26 weeks). Bars are `signal`; white bars mark days a version was tagged.
- Hovering a bar dims the others and shows a light tooltip with the exact count, the date and the change from the day before. Keyboard: arrow keys move between bars.
- One spotlight per screen. Everything else sits on plain `surface`.
- The panel ground is a soft `spotlight-glow` to `spotlight` gradient from the top-left corner; corners are `radius-xl`.
