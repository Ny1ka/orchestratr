# Orchestratr

Orchestratr shows a whole project at a glance and keeps several people's coding agents from colliding. The interface is a quiet instrument panel: near-black and gray, one signal color, and numbers that matter set large. Everything else stays small, gray and one click away.

Dark is the default theme. Light is a full equal, not an afterthought.

## Principles

1. **The number is the hero.** Version and overall progress are the largest things on screen, in Geist Mono. Labels around them stay small and `text-muted`.
2. **One signal.** `signal` lime (`progress-fill` on bars) marks progress, the current phase and the single primary action. If two things on screen are lime and only one is progress, remove the other.
3. **Status is a word, not just a color.** Every state reads in text: "In sync", "Overlap", "Conflict", "In review". The color and dot only reinforce it.
4. **Three lines per card, at most.** Title, one status line, one meta line. Anything more opens in a drawer.
5. **Hairlines, not boxes.** Separate with 1px `border` lines and spacing. No shadows on cards; `shadow-overlay` is only for things that float (menus, dialogs, drawers).
6. **Machine things are mono.** Versions, branches, file paths, SHAs, CLI commands and durations use the mono family.

## Voice

Short, plain, specific. Sentence case everywhere except `label` style headers, which are uppercase.

| Do | Don't |
| --- | --- |
| Overlap with Aidan in `Shared/Combat` | Heads up! Possible conflict detected!! |
| Merged 4m ago | Successfully merged your amazing changes |
| No tasks yet. Run `orx claim` from your agent to start one. | Nothing to see here 👀 |
| Conflict in 2 files. Your agent has the details. | An error occurred. |

No emoji, no exclamation marks, no "AI magic" language. Name the person and the place: who, which task, which files.

## Color

Semantic tokens only; never a raw hex in product code.

- **Grounds:** `bg` behind everything, `surface` for cards and panels, `surface-raised` for hover, menus and selected items.
- **Lines:** `border` for hairline dividers, `border-strong` for the edges of inputs and secondary buttons.
- **Text:** `text` for content and numbers, `text-muted` for labels and meta, `text-faint` for icons and placeholders only (it is 3:1, not for reading).
- **Signal:** `signal` fills the primary button (text on it is `on-signal`). `progress-fill` fills every progress bar over `track`. `signal-text` is the accent used as text, links and the `focus-ring`. `signal-soft` tints the current phase card and selected cards.
- **Status:** `success` (In sync, Done), `warning` (Overlap, stale, behind), `danger` (Conflict, failed), `info` (In review). Each has a `-soft` background for pills. Status colors never decorate.
- **Agents:** `agent-claude`, `agent-codex`, `agent-cursor`, `agent-human` color the small dot and monogram in agent chips. They identify who did the work and never mean a status.

Every text token meets 4.5:1 on `bg`, `surface` and `surface-raised` in both themes. Control borders and `progress-fill` meet 3:1.

## Type

Two families: **Geist** (sans) for words and **Geist Mono** for numbers and machine strings. Both load from Google Fonts; the stacks fall back to Inter and JetBrains Mono, then system fonts.

| Style | Use |
| --- | --- |
| `metric-xl` 56/56 mono | Overall progress, once per screen |
| `metric-lg` 32/36 mono | Current version in the project header |
| `metric-sm` 18/24 mono | Phase percentages, stat counts |
| `mono-meta` 12/16 mono | Branches, version chips, SHAs, durations |
| `heading` 20/28 | Project name, page titles |
| `title` 14/20 semibold | Card titles, task titles, panel headers |
| `body` 14/20 | Descriptions and drawer text |
| `label` 11/16 uppercase | Board column headers, section labels |
| `caption` 12/16 | Meta lines, timestamps |
| `code` 13/20 mono | CLI commands and paths |

Use tabular numbers (`font-variant-numeric: tabular-nums`) anywhere digits update live.

## Space, size and shape

A 4px grid. Cards pad `space-3` (task) or `space-4` (phase, panel); sections sit `space-6` apart; the page pads `space-6` to `space-8` at the sides. The content column maxes out at `size-content` (1280px) beside a `size-rail` (224px) navigation rail.

Corners: `radius-xs` for tags and chips, `radius-sm` for buttons and inputs, `radius-md` for cards and panels, `radius-lg` for dialogs and drawers, `radius-pill` for status pills, bars and avatars.

Progress bars are `size-bar` (6px) on cards and `size-bar-lg` (10px) for the overall bar. Controls are `size-control` (32px) tall.

## Layout of the project home

One screen, no scrolling at 1440 × 900:

1. **Header row:** project name (`heading`), version tag, sync pill, collaborator stack on the right.
2. **Progress hero:** overall percentage in `metric-xl` with the overall bar and a one-line summary ("14 of 22 tasks done").
3. **Phase row:** phase cards left to right in order; the current phase carries `signal-soft` and a `progress-fill` edge.
4. **Two columns below:** "In motion" (active claims) on the left, "Recent activity" on the right.

See the **ProjectHome** page preview for the composed screen.

## Iconography

Use Lucide icons at 16px with a 1.75 stroke, colored `text-muted` (or `text` when active). Icons sit beside a word; an icon alone needs a tooltip and an `aria-label`.

There is no logo yet. Until one exists, the product name is set in Geist 600 with -0.02em tracking. Agents are shown with letter monograms in their agent color (CC, CX, CR, H), never vendor logos.

## Motion

State changes ease out over 120 to 200 ms. Progress bars animate their fill once when a view loads and when a value changes. Nothing loops, pulses or bounces, except the small live presence dot. Under `prefers-reduced-motion: reduce`, every transition is instant.

## Accessibility

- Focus is always visible: a 2px `focus-ring` outline with a 2px offset.
- Status is never color alone (see Principles).
- The board is fully keyboard-operable: arrows move focus, Enter opens a card, M moves it.
- Every live region that updates (sync pill, activity feed) is announced politely.

## Using this system

Load `tokens.css` (custom properties per theme via `data-theme="dark"` or `"light"` on `<html>`) and `components/bundle.css` (the `orx-` component classes). Components are documented as HTML and CSS here; rebuild them as React components in the app with the same class names and tokens. Read each component's README before using it.
