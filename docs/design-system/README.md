# Orchestratr

Orchestratr shows a whole project at a glance and keeps several people's coding agents from colliding. The interface is a quiet instrument panel: near-black and gray, one signal color, one glowing spotlight panel, and the numbers that matter set big and light. Everything else stays small, gray and one click away.

Dark is the default theme. Light is a full equal, not an afterthought.

## Principles

1. **One spotlight per screen.** The most important thing (overall progress on the project home) lives in a single dark `spotlight` panel. Everything else sits on plain `surface`.
2. **Big, light numbers.** Key figures use the light weight at large sizes, with decimals and units muted: "48" then ".6%". Labels around them stay small and `text-muted`.
3. **One signal.** `signal` lime marks progress, the chart, the current phase and the single primary action. If two things on screen are lime and only one is progress, remove the other.
4. **Status is a word, not just a color.** Every state reads in text: "In sync", "Overlap", "Conflict", "In review". The color and dot only reinforce it.
5. **Show the detail on hover.** Charts and bars show the exact value, date and change in a tooltip instead of printing every number on the page.
6. **Three lines per card, at most.** Title, one status line, one meta line. Anything more opens in a drawer.
7. **An 8px rhythm.** Gaps between cards and sections are multiples of 8 (`space-2`, `space-4`, `space-6`). The 4px steps are for inside small components only.
8. **Machine things are mono.** Versions, branches, file paths, SHAs, CLI commands and durations use the mono family.

## Logo

The mark is three lanes of parallel work merging into one main line, on a `signal` tile with rounded corners. The wordmark is "orchestratr" in lowercase Geist 600 with tight tracking.

| File | Use |
| --- | --- |
| `orchestratr-lockup-on-dark.svg` | Top bar, sign-in and invite pages on dark grounds |
| `orchestratr-lockup-on-light.svg` | The same on light grounds |
| `orchestratr-mark.svg` | Favicon and small spaces; works down to 16px |
| `orchestratr-mark-dark.svg` | App icon (PWA), and anywhere a lime tile would clash |
| `orchestratr-glyph-ink.svg`, `orchestratr-glyph-white.svg` | One-color uses: on lime, on photos, stickers |

Keep clear space of a quarter of the mark's height around it. Never recolor the lanes, outline the tile, stretch it or retype the wordmark in another font. In running text the product is written "Orchestratr".

## Voice

Short, plain, specific. Sentence case everywhere except `label` style headers, which are uppercase.

| Do | Don't |
| --- | --- |
| Overlap with Aidan in `Shared/Combat` | Heads up! Possible conflict detected!! |
| Merged 4m ago | Successfully merged your amazing changes |
| No tasks yet. Run `orx claim` from your agent to start one. | Nothing to see here 👀 |
| Conflict in 2 files. Your agent has the details. | An error occurred. |

No greetings, no emoji, no exclamation marks, no "AI magic" language. Name the person and the place: who, which task, which files.

## Color

Semantic tokens only; never a raw hex in product code.

- **Grounds:** `bg` behind everything, `surface` for cards and panels, `surface-raised` for hover, menus and selected items.
- **Lines:** `border` for hairline dividers, `border-strong` for the edges of inputs and secondary buttons.
- **Text:** `text` for content and numbers, `text-muted` for labels, meta and fractional digits, `text-faint` for icons and placeholders only (3:1, not for reading).
- **Signal:** `signal` fills the primary button (text on it is `on-signal`) and the chart bars. `progress-fill` fills every progress bar over `track`. `signal-text` is the accent used as text and the `focus-ring`. `signal-soft` tints the current phase card and selected cards.
- **Spotlight:** `spotlight` is the ground of the one hero panel, dark in both themes, with a soft `spotlight-glow` gradient from its top-left corner. Text on it is `on-spotlight` and `on-spotlight-muted`; lines and controls inside use `spotlight-line`.
- **Inverse:** `inverse` with `on-inverse` marks the active tab and selected segment. It is the only flipped-contrast element on the page.
- **Tooltip:** `tooltip`, `on-tooltip` and `on-tooltip-muted`: hover cards are always light, so they stand out on the spotlight and on surfaces alike.
- **Status:** `success` (In sync, Done, up), `warning` (Overlap, stale, behind), `danger` (Conflict, failed), `info` (In review, releases). Each has a `-soft` background for pills. Status colors never decorate.
- **Agents:** `agent-claude`, `agent-codex`, `agent-cursor`, `agent-human` color the small monogram in agent chips. They identify who did the work and never mean a status.

Every text token meets 4.5:1 on its grounds in both themes. Control borders, chart bars and `progress-fill` meet 3:1.

## Type

> In the app, Geist Mono is the one typeface (the owner's choice): `--font-sans` points at it in `apps/web/app/globals.css`. Pointing it back at Geist restores the pairing below.

Two families: **Geist** (sans) for words and figures, **Geist Mono** for machine strings. The font files ship in `fonts/` (Geist 300 to 600, Geist Mono 400 and 500); the stacks fall back to Inter and JetBrains Mono, then system fonts.

| Style | Use |
| --- | --- |
| `metric-xl` 64/64 light | Overall progress in the spotlight, once per screen |
| `metric-lg` 40/44 light | The number on stat cards |
| `metric-sm` 20/24 medium | Phase percentages, small counts |
| `display` 36/40 regular | Project name at the top of the project home |
| `eyebrow` 13/20 | One line above the display title |
| `heading` 18/24 medium | Panel and section titles |
| `title` 14/20 semibold | Card and task titles |
| `body` 14/20 | Descriptions and drawer text |
| `label` 11/16 uppercase | Board column headers, section labels |
| `caption` 12/16 | Meta lines, timestamps |
| `code` 13/20 mono | CLI commands and paths |
| `mono-meta` 12/16 mono | Branches, version tags, SHAs, durations |

Use tabular numbers (`font-variant-numeric: tabular-nums`) anywhere digits update live.

**Font options.** Two alternatives are previewed side by side with Geist in the FontOptions component: **Manrope + JetBrains Mono** (rounder and friendlier) and **IBM Plex Sans + IBM Plex Mono** (more engineered, with a true matching mono). All are free under the SIL Open Font License. Switching changes only `type.families` and the files in `fonts/`.

## Space, size and shape

The 4px grid underlies everything; layout uses its 8px multiples. Cards pad `space-4` or `space-5`; the spotlight pads `space-6`; cards in a row sit `space-4` apart and sections `space-6` apart. Content maxes out at `size-content` (1280px) under a `size-nav` (56px) top bar.

Corners grow with size: `radius-xs` for tags, `radius-sm` for inputs, `radius-md` for task and phase cards and tooltips, `radius-lg` for panels and stat cards, `radius-xl` for the spotlight, and `radius-pill` for buttons, tabs, pills, chips, bars and avatars.

Progress bars are `size-bar` (6px) on cards and `size-bar-lg` (8px) for the overall bar. The spotlight's chart is `size-chart` (128px) tall. Buttons and icon buttons are `size-control` (36px).

## Layout of the project home

1. **Top bar:** logo left, pill tabs centered (Home, Board, Timeline, Versions, People), search, collaborators and Invite on the right.
2. **Title block:** an eyebrow line (project type, people, start date), the project name in `display`, and the version tag and sync pill on the right.
3. **Spotlight row:** the overall progress spotlight (two thirds) beside the merge queue stack and an Open overlaps stat card (one third).
4. **Phase row:** phase cards in order; the current phase carries `signal-soft` and a `progress-fill` edge.
5. **Two columns:** In motion (active claims) and Recent activity.

Above the fold at 1440 × 900: rows 1 to 4. See the **ProjectHome** page preview for the composed screen in both themes.

## Iconography

Use Lucide icons at 16px with a 1.75 stroke, colored `text-muted` (or `text` when active). In stat cards an icon sits in a 32px outlined circle in the top-right corner. An icon alone, as in an icon button, needs a tooltip and an `aria-label`.

Agents are shown with letter monograms in their agent color (CC, CX, CR, H), never vendor logos.

## Motion

State changes ease out over 120 to 200 ms. Progress bars animate their fill once when a view loads and when a value changes. Chart bars dim to 45% while another bar is hovered. Nothing loops, pulses or bounces, except the small live presence dot. Under `prefers-reduced-motion: reduce`, every transition is instant.

## Accessibility

- Focus is always visible: a 2px `focus-ring` outline with a 2px offset.
- Status is never color alone (see Principles).
- Chart bars are reachable by keyboard (arrow keys) and the tooltip's text is announced.
- The board is fully keyboard-operable: arrows move focus, Enter opens a card, M moves it.
- Every live region that updates (sync pill, activity feed) is announced politely.

## Using this system

Load `tokens.css` (custom properties per theme via `data-theme="dark"` or `"light"` on `<html>`, plus `@font-face` rules for the bundled fonts) and `components/bundle.css` (the `orx-` component classes). Components are documented as HTML and CSS here; rebuild them as React components in the app with the same class names and tokens. Read each component's README before using it.
