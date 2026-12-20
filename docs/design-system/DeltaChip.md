# DeltaChip

A small pill showing how a number moved and over what period; it sits beside or under a big figure.

- Up and good: `success`. Down or behind: `warning` (never `danger`; slipping is not failing). No change: neutral.
- Always say the period or the unit ("this week", "merges"). An arrow and a bare percentage is not enough.
- Inside the spotlight it turns neutral (`spotlight-line` fill) so the lime chart stays the only color there; inside a tooltip it inverts.
