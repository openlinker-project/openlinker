# Frontend UI Style Guide

## Purpose

This document defines the visual and interaction style for the OpenLinker frontend.

The frontend should feel like a commerce operations cockpit:

- status-first
- dense but readable
- modern but restrained
- fast to scan
- strong on diagnostics and exception handling

It should not feel like a generic admin template, a settings-heavy CRUD backoffice, or a marketing site disguised as an application.

## Product Feel

OpenLinker should feel closer to:

- Shopify admin clarity
- Linear-level polish
- internal operations console efficiency

OpenLinker should feel less like:

- a glassmorphism dashboard
- a legacy ERP
- a form dump
- a menu jungle

## Direction (FE-002)

Adopted during the UI refactor epic ([#236](https://github.com/openlinker-project/openlinker/issues/236)).

**Aesthetic baseline:** **shadcn/ui** look-and-feel (compact inputs, subdued palette, restrained shadows, clean proportions, small radii) — **implemented in vanilla CSS**, not Tailwind.

**Density posture:** *restrained cockpit* (Linear × Shopify admin). Typography-led hierarchy, generous-but-purposeful spacing, color reserved for operational meaning. Targeted *denser* patterns transplanted from a data-oriented variant: sparklines on KPI cards, filter chip bars above tables, monospace for every timestamp / ID / duration, and a queue-pressure composition widget for triage surfaces.

**Type pairing:** **IBM Plex Sans** for UI, **IBM Plex Mono** for identifiers, timestamps, durations, payload fields, and numeric columns. Self-hosted under `apps/web/public/fonts/` with SIL OFL `LICENSE.txt` alongside; `@font-face` declarations in `src/index.css` scope the subset to `latin` + `latin-ext`. Falls back to system sans.

**Foundation libraries** (headless only — see `## External Libraries`):
- `@tanstack/react-table` — `DataTable` state engine
- `@tanstack/react-virtual` — long lists (e.g., the 4,677-row Jobs & Logs page)
- `@radix-ui/react-*` — `Dialog`, `Select`, `DropdownMenu`, `Tooltip`, `Popover`, `Toast`, `Tabs`

**Non-goals for this direction:** NOC/Datadog-grade density. Chart-heavy dashboards. Mobile-first layouts. These are explicitly rejected by the audit; OL operators are not 24/7 monitoring staff.

## Core Principles

### Status First

System health, failures, stale data, pending actions, and manual review states must be visible without opening deep detail screens.

### High Information Density

Operators work with queues, lists, statuses, and history. The UI should support fast scanning without wasting vertical space.

### Progressive Disclosure

Show the essential view first. Hide advanced details in tabs, drawers, panels, expandable sections, or raw-data views.

### Consistent Patterns

Every module should reuse the same patterns for:

- list and detail
- filters and saved views
- activity timelines
- setup wizards
- mapping editors
- health drilldowns

### Debuggable By Design

Raw payloads, sync history, error details, retry context, and entity timelines must be accessible.

## Shell Layout

The shell should be structured as:

```text
Left navigation
Top utility bar
Main workspace
Optional right utility rail
```

### Left Navigation

The left navigation is persistent and grouped **by the operator's work** ("variant F", #4551). The shipped composition lives in `apps/web/src/app/nav-registry.ts`, which is the source of truth; a page's breadcrumb group must match the group it sits in (`routes/nav-crumb-groups.test.ts`).

**Top block** (no heading): Start; Analytics ▸ (Sales, Gift cost); Automations ▸ (Rules, Run history).

**Pinned**: shortcuts the operator stars on hover, kept in `localStorage` (`ol.nav.pins.v1`, default Pack bench and Failed orders). A pin the session cannot open is not shown.

**Sales**: Orders ▸ (Failed, At risk); Returns; Customers; Sales documents.

**Catalog**: Products ▸ (Cost prices); Listings; Promotions.

**Warehouse & shipping**: Fulfilment; Pack bench; Shipments; Stock movements.

**Administration**: Connections ▸ (Available integrations, System health); Diagnostics ▸ (Background jobs, Webhooks, Sync progress, Duplicate stock); Settings ▸ (Users, MCP tokens, AI pages - admin areas, locked in demo mode for a non-admin).

What's new is not in the menu: it lives under the bell in the top bar.

Submenus:
- At most two levels. Submenus expand in place.
- Group headings fold their group in the desktop sidebar. Every group starts open; the closed ones are kept in `localStorage` (`ol.nav.groups.closed.v1`). A closed group shows its attention count and is tinted when it holds the open page. The phone drawer keeps plain headings.
- Any row can be pinned with its star, a row with a submenu as a whole (`menu:<id>`). The top block (Start, Analytics) cannot: it is always first and never folds.
- A submenu with its own page is a split row: the name links to that page and opens the submenu, the chevron (`aria-expanded`, `aria-controls`) only toggles. Its landing page is not repeated inside.
- The submenu holding the open page opens on navigation. Open state is kept in `localStorage` (`ol.nav.open.v1`).
- A closed submenu shows the sum of its children's attention counts (failed jobs, failed webhooks, failed orders, dispatch risk) as a warning pill. Totals (orders, customers, listings, connections) never roll up.
- A submenu whose children are all gated away is dropped; one left with a single child becomes a plain row.
- Icons (24-grid line icons, `app/nav-icons.tsx`) on top-level rows only.

Rules:
- No "Live" pills on any live nav item.
- No CTAs in the nav (`Add connection` belongs on `/connections`, not in the sidebar).
- Active item: 2px inset accent-primary shadow on the left edge + `--bg-surface-muted` background + semibold weight.
- Route label, page title, and URL should use the same noun — either "Connections" or "Integrations" throughout, not both.
- Nav width: `240px`, or `56px` folded to the icon strip (desktop only, `ol.nav.collapsed.v1`). Rows keep their height in both, so icons never move. On the strip every icon opens a menu beside it in the `DropdownMenu` popover, and only attention counts stay visible. The page widens into the freed space: its right edge never moves.
- Group labels are `10px / 600 / 0.11em tracking / uppercase` in `--text-muted`.

### Top Utility Bar

The top bar should prioritize utility over decoration and may contain:

- organization or workspace context
- environment context
- global search
- issues or notifications
- quick actions
- profile or permissions

### Main Workspace

Every major screen follows this structure:

```text
Page header
├── breadcrumb (if nested)
├── title (22 px / 600)
├── description (13 px / --text-secondary)
└── actions slot

Workspace
├── status banner (only when degraded / incident / warning)
├── filters or search (chip-based FilterBar)
├── primary content
└── optional detail panel or secondary context
```

**Vertical budget:** on a 900 px viewport the topbar consumes 52 px, the page header ~70 px, so primary content must appear within ≤ 120 px of the viewport top. No empty "workspace strip" or duplicated org/env banner. This is enforced; the FE-001 baseline consumed ~22 % of viewport here and broke the cockpit feel.

## Visual Direction

### Surfaces

Prefer:

- solid surfaces
- subtle elevation
- thin borders
- limited shadow

Avoid:

- translucent glass panels
- heavy gradients
- over-rounded cards
- decorative glow effects

One exception: the brand glow behind the login page and the signed-in app (`DashboardGlow`, #4305). It is allowed because it stays behind content, at low intensity, and never competes with data:

- two dim accent orbs (light 10% / 6%, dark 9% / 7% of the accent), with muted text over an orb's centre keeping 4.5:1;
- it moves only by `transform` and does no layout work;
- its pointer parallax is off for touch input, it breathes for about half a minute after a page change and then stops, so an idle page draws no frames, and it is fully still under reduced motion.

Do not add a second glow or reuse this one as a highlight on a component.

### FE-001 Visual Correction

The FE-001 baseline should move away from a dark SaaS concept-shot aesthetic and toward a light, enterprise e-commerce operations console.

Corrective direction:

- use a cool-grey light base with restrained accent usage (warm hue 80 reversed by #4341)
- reduce panel padding and decorative empty space
- replace roadmap or product-planning content with operator-facing queues, health lists, and activity views
- prefer tables, compact lists, and timelines over large descriptive cards
- keep the shell informational, not editorial

### Visual System v2 (#775)

The current visual system supersedes the monochrome stance from #371. The flat monochrome accent surfaced as the "doesn't feel like a designed product" complaint — #775 reintroduces a brand accent and rebuilds the palette on a perceptual model.

- **Signal-orange accent** — `--accent-primary` is `oklch(68% 0.18 50)` in light, `oklch(72% 0.18 50)` in dark. Used sparingly: primary buttons, active-tab underline, KPI top-rule, pulsing live dot, focus rings, stepper done state, chip-active fill. Status hues remain reserved for status meaning.
- **OKLCH-driven palette** — both themes share a single perceptual model. Cool-grey neutrals in both themes (light hue 260, dark hue 270).
- **Cool greys and toned statuses (#4341, partial reversal of #775)** — PO decision for the pack bench v7 redesign (#4340): neutrals move from warm cream (hue 80) to cool grey (hue 260), status `-soft` / `-border` tones are barely tinted and warning moves from yellow (hue 85) to a low-chroma amber (hue 70), the signal-orange accent stays. Colour is left for status and the accent. New tokens: `--bg-selected`, `--ink` / `--on-ink`, `--ring-hairline`, `--elev-1..3` (ring plus shadow used instead of a border).
- **Live reference** — navigate to `/dev/ui` in the running app (admin tree, hidden from nav). Three tabs: Brandbook (every token), Primitives (kitchen sink), Patterns (composed cockpit examples). Use it as the canonical visual reference.

## Theme Tokens

Tokens are OKLCH-driven (#775), so both light and dark themes share one perceptual model. Drift is enforced — every CSS var in `:root` must appear in `apps/web/src/shared/theme/tokens.ts` and is checked by `scripts/check-design-tokens.mjs` under `pnpm lint`.

Light theme tokens (canonical source: `apps/web/src/index.css :root`):

```css
:root,
[data-theme='light'] {
  /* Surfaces — cool-grey OKLCH ramp (hue 260, #4341) */
  --bg-canvas: oklch(97.4% 0.003 260);
  --bg-shell: oklch(96.6% 0.003 260);
  --bg-surface: #ffffff;
  --bg-surface-elevated: #ffffff;
  --bg-surface-muted: oklch(96% 0.005 80);
  --bg-surface-hover: oklch(93% 0.006 80);
  --bg-muted: oklch(96% 0.005 80);
  --bg-strong: oklch(93% 0.006 80);

  /* Borders */
  --border-subtle: oklch(93.5% 0.006 80);
  --border-default: oklch(88% 0.008 80);
  --border-strong: oklch(78% 0.010 80);
  --border-focus: oklch(68% 0.18 50);

  /* Text */
  --text-primary: oklch(20% 0.012 80);
  --text-secondary: oklch(38% 0.010 80);
  --text-muted: oklch(52% 0.008 80);
  --text-disabled: oklch(70% 0.005 80);
  --text-inverse: oklch(96% 0.005 80);
  --text-on-primary: oklch(18% 0.012 50);  /* paired with accent for contrast */
  --text-link: oklch(50% 0.14 250);

  /* Signal-orange accent (#775) — sparingly: primary CTAs, active-tab
     underline, KPI top-rule, pulsing live dot, focus rings. */
  --accent-primary: oklch(68% 0.18 50);
  --accent-primary-hover: oklch(62% 0.19 50);
  --accent-primary-active: oklch(56% 0.20 50);
  --accent-primary-soft: oklch(96% 0.04 60);
  --accent-primary-soft-strong: oklch(40% 0.16 50);
  --accent-primary-border: oklch(85% 0.10 55);
  --accent-focus: oklch(68% 0.18 50);
  --accent-ring: oklch(68% 0.18 50 / 0.30);

  /* Status — each tone ships base / soft / border / fg / strong.
     Hues spaced for distinction (success 150, warning 85, error 25,
     info 245, review 290, conflict 45). */
  --status-success: oklch(54% 0.14 150);
  --status-success-soft: oklch(96% 0.04 150);
  --status-success-border: oklch(85% 0.08 150);
  --status-success-fg: oklch(36% 0.12 150);
  --status-success-strong: oklch(36% 0.12 150);

  --status-warning: oklch(72% 0.16 85);
  --status-warning-soft: oklch(96% 0.05 85);
  --status-warning-border: oklch(85% 0.10 85);
  --status-warning-fg: oklch(42% 0.12 80);
  --status-warning-strong: oklch(42% 0.12 80);

  --status-error: oklch(58% 0.20 25);
  --status-error-soft: oklch(96% 0.04 25);
  --status-error-border: oklch(85% 0.10 25);
  --status-error-fg: oklch(42% 0.16 25);
  --status-error-strong: oklch(42% 0.16 25);

  --status-info: oklch(56% 0.14 245);
  --status-info-soft: oklch(96% 0.03 245);
  --status-info-border: oklch(85% 0.08 245);
  --status-info-fg: oklch(40% 0.12 245);
  --status-info-strong: oklch(40% 0.12 245);

  --status-review: oklch(58% 0.16 290);
  --status-review-soft: oklch(96% 0.04 290);
  --status-review-border: oklch(85% 0.08 290);
  --status-review-fg: oklch(42% 0.14 290);
  --status-review-strong: oklch(42% 0.14 290);

  --status-conflict: oklch(64% 0.16 45);
  --status-conflict-soft: oklch(96% 0.05 45);
  --status-conflict-border: oklch(85% 0.10 45);
  --status-conflict-strong: oklch(40% 0.14 45);

  --status-disabled: oklch(55% 0.008 80);
  --status-disabled-soft: oklch(95% 0.005 80);
  --status-disabled-border: oklch(85% 0.008 80);
  --status-disabled-fg: oklch(38% 0.010 80);
  --status-disabled-strong: oklch(38% 0.010 80);

  /* Tracking, motion, spacing, radii, shadows live in the same :root
     block. See apps/web/src/index.css for the full catalogue. */
}
```

## Color Usage Rules

- canvas and shell stay neutral
- **the primary CTA is signal orange** (`var(--accent-primary)`) paired with `var(--text-on-primary)` (near-black so contrast survives at small sizes). The accent is the brand mark — use sparingly: primary buttons, active-tab underline, KPI top-rule, pulsing live dot, focus rings, stepper done indicator, chip-active fill. (#775 reverses the monochrome stance of #371.)
- **status hues are reserved for status meaning** — five tones (success / warning / error / info / review) plus `conflict` and `disabled`, each with `*` / `*-soft` / `*-border` / `*-fg`. Don't borrow them for decorative tinting.
- semantic colors appear mainly in badges, icons, row markers, and compact highlights
- large panels should not use semantic fills unless the whole panel is an alert or incident state
- neutral borders should dominate the interface
- **color marks the exception, not the normal case (#2507)** — a finished or expected state is plain ink; only a state someone has to act on is tinted. This is a *different* rule from the one below, and both apply: colour-alone is about whether a colour-blind operator can read the state, this one is about whether colour still means anything. A sales-document column that tinted every row green on a healthy list was the case that produced it — colour appearing everywhere carries no information, so `Registered` and `Issued` render in `--text-secondary` with a small `--status-success` tick, in-flight states get a muted glyph plus one pulsing `--status-info` dot, and only `Unconfirmed`, `Rejected` and `No routing` take a status hue. The tick-versus-dot-versus-nothing distinction is what keeps done, working and idle separable without colour at all.
- **color is never the only signal** — pair tone with text, icon, or dot. `StatusBadge` enforces this by combining tone + leading dot + mono-caps label.

## Dark Mode

Dark mode ships as a user toggle. The `ThemeProvider` reads the user's
saved choice from `localStorage` (`openlinker.theme`), falling back to
`prefers-color-scheme`. The resolved theme is written onto
`<html data-theme="...">` so every token swap cascades automatically.
An inline FOUC guard in `apps/web/index.html` sets the attribute
**before React hydrates** to avoid a flash of light theme on first paint.

Dark-mode palette overrides live in `apps/web/src/index.css` under the
`html[data-theme='dark']` block — only colour tokens are remapped. The
spacing, radii, shadows, and typography scales are shared across themes.

The theme toggle itself lives in the top-bar user-chip dropdown as a
three-option radiogroup (Light / Dark / System). It is a shared primitive
at `apps/web/src/shared/ui/theme-toggle.tsx`.

### Color

The dark canvas is a **cool graphite ramp** (hue 270 with very low chroma) — neutral with a faint cool whisper, deliberately not navy. Surfaces step from `oklch(14% …)` (canvas) up to `oklch(28% …)` (strong/hover). Text inverts the same way as light: high-contrast primary, secondary, muted.

The signal-orange accent **stays orange in dark mode** (slightly brighter at `oklch(72% 0.18 50)` for legibility on dark surfaces) so the brand mark is consistent across themes. Status hues lift in brightness so soft backgrounds don't wash out on dark surfaces (#775).

```css
html[data-theme='dark'] {
  /* Surfaces — cool graphite ramp */
  --bg-canvas: oklch(14% 0.005 270);
  --bg-shell: oklch(16% 0.006 270);
  --bg-surface: oklch(19% 0.007 270);
  --bg-surface-elevated: oklch(22% 0.008 270);
  --bg-surface-muted: oklch(24% 0.009 270);
  --bg-surface-hover: oklch(28% 0.010 270);
  --bg-muted: oklch(24% 0.009 270);
  --bg-strong: oklch(28% 0.010 270);

  /* Borders */
  --border-subtle: oklch(24% 0.010 270);
  --border-default: oklch(30% 0.012 270);
  --border-strong: oklch(42% 0.014 270);
  --border-focus: oklch(72% 0.18 50);

  /* Text */
  --text-primary: oklch(96% 0.006 270);
  --text-secondary: oklch(78% 0.010 270);
  --text-muted: oklch(60% 0.012 270);
  --text-disabled: oklch(42% 0.012 270);
  --text-inverse: oklch(20% 0.012 80);
  --text-on-primary: oklch(16% 0.012 50);
  --text-link: oklch(76% 0.14 245);

  /* Accent — brighter for legibility on dark surfaces (#775) */
  --accent-primary: oklch(72% 0.18 50);
  --accent-primary-hover: oklch(78% 0.18 50);
  --accent-primary-active: oklch(84% 0.16 50);
  --accent-primary-soft: oklch(28% 0.08 50);
  --accent-primary-soft-strong: oklch(86% 0.14 60);
  --accent-primary-border: oklch(40% 0.14 55);
  --accent-focus: oklch(72% 0.18 50);
  --accent-ring: oklch(72% 0.18 50 / 0.40);

  /* Status — chroma kept; hues spaced as in light. See index.css for
     the full set (success / warning / error / info / review / conflict /
     disabled). */
}
```

The palette is intentionally restrained:

- neutral background, surface, elevated surface
- strong primary text, muted secondary text, clear border color
- semantic status tones (success, warning, error, info, inactive, conflict / manual review) — chroma reserved for state, never decoration

Color must never be the only signal. Every status must also have text and, where useful, an icon.

### Typography

Typography should prioritize scanning and system clarity.

**Adopted pairing (FE-002):**
- UI sans-serif: **IBM Plex Sans**, weights 400 / 500 / 600 / 700
- Monospace: **IBM Plex Mono**, weights 400 / 500 / 600

IBM Plex was chosen over Inter / Geist / system defaults because it carries operator/technical heritage without feeling generic, and it renders cleanly at the 12–14 px sizes we use heavily.

**Self-hosted woff2 files** live under `apps/web/public/fonts/` with the SIL OFL `LICENSE.txt` alongside. `@font-face` declarations in `src/index.css` scope the subset to `latin` + `latin-ext` (ranges sourced from `@fontsource`'s `unicode.json`) and set `font-display: swap`. The hot-path weights (sans 400, sans 600, mono 400) are `<link rel="preload">`'d from `apps/web/index.html` to eliminate FOUT on first paint. No external font CDN is consulted at runtime.

Recommendations:

- restrained page-title sizes
- clear section headings
- compact body text
- consistent metadata style

Type scale:

- page title: `22 / 28`, 600, `-0.02em` tracking
- section title: `14 / 20`, 600
- body: `13.5 / 20`
- metadata or labels: `12 / 16`
- uppercase eyebrows: `10.5 / 16`, 600, `0.09em` tracking
- table headers: `10.5 / 16`, 600, `0.09em` tracking, uppercase, `--text-muted`
- mono body: `12 / 18`, `-0.01em` tracking

Use monospace for:

- identifiers (`ol_order_…`, connection UUIDs)
- timestamps and durations (`11:47:22`, `312ms`, `2h 14m`)
- payload field labels and JSON
- numeric columns in tables (with `font-variant-numeric: tabular-nums`)
- system references and cursors

### Spacing And Shape

Use the strict 4 px spacing scale via `var(--space-{n})` tokens (1=4 / 2=8 / 3=12 / 4=16 / 5=24 / 6=32 / 7=48 / 8=64). Avoid raw rem values where a token exists — keeps the grid honest at refactor time.

Radii come from one four-step scale, named by role. Pick the token by **what the element is**, never by how round it should look:

| Token | Value | Use for |
|---|---|---|
| `var(--radius-inner)` | 4 px | small parts inside a control: checkbox, kbd, swatch, chart mark, a focus ring hugging inline text |
| `var(--radius-control)` | 6 px | anything clicked or typed into (button, input, select, chip, status badge, tab, menu item) and any box nested inside a card (callout, inline note, list row) |
| `var(--radius-surface)` | 10 px | a standalone container: card, panel, table container, popover, dialog, drawer, toast, sheet |
| `var(--radius-pill)` | 9999 px | only shapes round by nature: toggle track, progress bar, count bubble |

The pack bench and automations (#4340) are drawn on a softer, larger scale and have their own roles. Use them only inside that family:

| Token | Size | Use for |
|---|---|---|
| `var(--radius-kbd)` | 5 px | keyboard-shortcut caps |
| `var(--radius-control-lg)` | 8 px | large selects and icon buttons |
| `var(--radius-callout)` | 12 px | toasts, rule cards, attention callouts |
| `var(--radius-panel)` | 14 px | side panels, suggestion and empty-state panels |
| `var(--radius-dialog)` | 16 px | dialogs and blocking overlays |
| `var(--radius-2xl)` | 18 px | the floating bench card, the phone-width stage |
| `var(--radius-stage)` | 20 px | the packing stage and the lock card |

`--radius-xs`, `--radius-sm`, `--radius-md`, `--radius-lg` and `--radius-xl` (the size names v0.22.0 published) stay declared as deprecated aliases of `inner`, `control`, `control-lg`, `surface` and `panel`, at the same pixels, so a plugin stylesheet that reads them keeps its corners. They are declared in `libs/ui/src/styles/tokens.css`. `scripts/check-css-radius.mjs` rejects them inside `apps/web` and `libs/ui`.

Every role points at a raw size step (`--radius-2` ... `--radius-20`). The steps exist so every radius that already shipped has an exact token; write a role, not a step. `scripts/check-css-radius.mjs` caps how many raw steps may appear (`RAW_STEP_BUDGET`), so the count can only go down.

`0`, `50%` (circles), `1px` and `inherit` stay legal. A part that paints its own background inside a rounded container (a table header band, a card footer) takes the container's radius on its outer corners or is clipped by the container; it never shows a square corner inside a round one. `scripts/check-css-radius.mjs` (in `pnpm check:invariants`) fails the build on any other `border-radius` value, so the scale cannot drift back.

Control heights use one ladder on the 4 px grid: `var(--control-h-xs)` 24 / `var(--control-h-sm)` 28 / `var(--control-h)` 32 / `var(--control-h-lg)` 40. A button and the field beside it take the same step. Chips and status badges keep at least `2px var(--space-2)` of padding.

Recommended defaults:

- page gutters: `var(--space-5)` to `var(--space-6)` (24 / 32 px)
- panel padding: `var(--space-4)` to `var(--space-5)` (16 / 24 px)
- avoid more than three visual depth levels on the same screen

### Canonical type scale (#775)

The scale below is what primitives now use. Keep page-level typography aligned with these rem values.

| Purpose | Rem | Pixels | Weight | Tracking |
|---|---|---|---|---|
| Display (KPI value, hero numbers) | `2rem` | 32 | 600 | `var(--tracking-tight)` |
| Page title | `1.75rem` | 28 | 600 | `var(--tracking-tight)` |
| Section title | `1.0625rem` | 17 | 600 | `var(--tracking-tight)` |
| Body | `0.875rem` | 14 | 400 | normal |
| Body (small / default control) | `0.8125rem` | 13 | 400 | normal |
| Metadata / labels | `0.75rem` | 12 | 500 | normal |
| Eyebrow / uppercase / mono-caps | `0.6875rem` | 11 | 500 | `var(--tracking-caps)` |

**Always pair numerics with `font-variant-numeric: tabular-nums`** (or the `.tabular` utility) — the cockpit table view depends on it for scan-ability.

#### Text size scale (#4261)

The values in the table above are the **Small (S) baseline**, the look before the text size switch existed. The user menu lets an operator pick one of four steps; the default is **M**, so the shipped UI is 12.5% larger than the table reads.

| Step | Zoom | Body renders at |
|---|---|---|
| S | 1.0 | 14px (the table as written) |
| M (default) | 1.125 | ~15.75px |
| L | 1.25 | 17.5px |
| XL | 1.375 | ~19.25px |

How it works, so new CSS stays compatible:

- The step is one `zoom` (`--ui-zoom`, set from `<html data-font-size>`), applied to the content of `body` and to Radix popper content. It scales text, spacing, radii and icons together, so **keep writing `px` and `rem` values as before**; never compensate for the step in a component.
- `vh`, `dvh` and `vw` ignore zoom. Write `calc(N * var(--ui-vh))`, `calc(N * var(--ui-dvh))` and `calc(N * var(--ui-vw))` instead of the raw units, or a full-height or full-width box overflows the viewport by the zoom factor.
- Anything that must stay in **screen pixels** (the ultrawide layout cap, `--layout-max-width`) divides by `--ui-zoom`.
- On a viewport of `640px` or less the step is ignored (`--ui-zoom: 1`): browser zoom is how people get large text there, and scaling again loses controls off the edge (WCAG 1.4.10).
- The switch is the shared `SegmentedSwitch` with `slideThumb`. Do not use Motion's `layoutId` for anything that sits inside a zoomed ancestor: it measures with `getBoundingClientRect`, which is wrong there.

## CSS Implementation Standard

The visual direction above must be enforced in CSS and component markup, not only in mockups.

Required implementation rules:

- define theme values as tokens first and consume those tokens in component rules
- avoid raw hex colors in component selectors; literals belong in the token layer
- prefer explicit component classes over broad descendant selectors such as `.panel p` or `.page-header h2`
- keep default HTML affordances useful: links should look like links unless a component intentionally restyles them
- style modifiers after their base rules and keep state classes explicit, for example `status-pill--error` or `context-chip--info`
- responsive overrides must match the layout model being changed; use grid overrides for grid layouts and flex overrides for flex layouts
- add or extend shared primitives before introducing page-specific one-off styling
- narrow-viewport table-to-cards (#1784): where a dense mapping/config table must stay usable on small screens, opt the table into `.data-table--stackable` and add a `data-label` to each `<td>`. At `<= 640px` a scoped block collapses each row into a card (source cell as the heading; remaining cells stack under their `data-label`). Prefer this over a "desktop-only" banner — the mapping page dropped `DesktopOnlyBanner` for it. The rule is scoped to the modifier so the app-wide `DataTable` is untouched.

Where CSS lives and how it ranks (#4436):

- A shared component's CSS lives next to it in `@openlinker/ui`: `libs/ui/src/components/<name>/<name>.css`. `libs/ui/src/styles/block-owners.json` says which component owns each BEM block.
- Page and feature CSS lives in the app: `apps/web/src/styles/app/*.css`, imported in order by `apps/web/src/index.css`.
- The cascade order is stated once, as layers: `@layer ol.tokens, ol.base, ol.components, app;`. App CSS always wins over the package, whatever the specificity, so restyle a component in its page context (`.orders-page .button`) without raising specificity.
- CSS imported from a component file instead of `index.css` must wrap itself in `@layer app { ... }`. Unlayered CSS beats every layer.
- `scripts/check-component-css-layers.mjs` (in `pnpm lint`) enforces the layer order, the imports, the lazy-CSS wrapper, and that no app rule styles a package component on its own.

The layering rules and the known gaps are in `libs/ui/DESIGN.md`.

Markup conventions:

- use dedicated classes for component text roles such as page title, page description, section title, panel copy, and state messages
- avoid styling bare tags inside containers when the intent is component-specific
- use semantic status text together with color; status color must never be the only signal
- keep interactive classes consistent across links and buttons so hover and focus behavior stays predictable

## Core Component Patterns

The design system should prioritize these primitives:

- `PageHeader`
- `StatusBadge`
- `MetricCard`
- `DataTable`
- `FilterBar`
- `BulkActionBar`
- `EmptyState`
- `ErrorState`
- `LoadingState`
- `DetailDrawer`
- `Timeline`
- `KeyValueList`
- `EntityTabs`
- `SetupStepper`
- `LogViewer`
- `RawPayloadPanel`

These primitives matter more than decorative hero sections or unusual card layouts.

## MVP Primitives Standard

FE-002 expanded the primitive layer in `apps/web/src/shared/ui`. Every primitive below is owned by us and styled via `index.css`. Where a Radix primitive is wrapped, its role is behavior + a11y only.

### Controls (unstyled wrappers over native HTML)

- `Button` — tones: `primary` (signal orange + `--text-on-primary`), `secondary` (surface + border), `ghost`, `danger`. Sizes via `className="button--{xs|sm|md|lg}"` (24 / 28 / 32 / 38 px). Icon-only via `button--icon`. Trailing keyboard shortcut affordance via `<span className="button__shortcut">⌘K</span>`.
- `Input` / `Textarea` / native `Select` — 32 px height (`var(--control-h)`), `var(--radius-control)`. Invalid state via `aria-invalid` or the `invalid` prop (mirrors danger-tone focus ring).
- Native `<input type="checkbox|radio">` — styled via `accent-color: var(--accent-primary)`. The form-controls rule excludes non-text input types so checkboxes keep their native 14 px size.
- `FormField` — label + control + description + error wiring (`aria-invalid`, `aria-describedby`). **Two contracts** (#2435): a single control element (`Input`, `Select`, `Textarea`, or a wrapper that forwards `id` / `aria-*` to the native element) is cloned with the wiring, as always. Anything else — a fragment, an array, several controls on one row, a conditional that can render `null` — is rendered as-is and nothing is cloned; the one control the label and error belong to takes its props from `useFormFieldControl()`, called in a child component and spread onto it. A control wrapped in a `div` alongside a sibling is NOT a single control (the `div` would receive the props), so use a fragment instead. `/dev/ui` → Primitives → Form controls shows both.
- `RangeNumberInput` — a bounded whole number as a restyled range slider (4 px `--border-default` track, accent fill, 16 px thumb, `--shadow-focus` ring on the thumb) beside a 6.5 rem number box, kept in step both ways. Drag and keyboard snap to a zero-anchored `step` grid (native `step` stays 1); typed out-of-range / empty text shows an inline error and leaves the slider alone until blur / Enter clamps it. An optional `marker` draws a "suggested" tick on the track and tints the fill past it in the warning tone. 44 px tall below 768 px. Never put `.control` on the range itself.
- `FieldError`, `FormErrorSummary`
- `LanguageSwitch` (#3858) — a flag-only trigger (24 px pill, sidebar footer and signed-out corner) that opens a centred, portalled list of the shipped languages with flag, native name and code. On hover or keyboard focus a wider pill fades in over the trigger and slides the native name out to the right of the flag; the trigger's accessible name always carries it (`Language: English`), so touch devices lose nothing but the hover sugar. Tab closes the list and returns focus to the trigger, and a language change refocuses the new trigger after `LocaleKeyed` remounts the tree. Mockup: `docs/plans/mockups/language-switch.html`.
- `Alert` — tonal variants matching status tokens, left-rule accent

### Tables

- `DataTable` — wraps `@tanstack/react-table` for sort/filter/column state. Dense rows (36 px default), row-click navigation, integrated empty state, status badge cells. `align` is **`'left' | 'right'` only** — the `.data-table__cell--center` rule was deleted in #2023 once it proved consumerless (its two former call sites, the dashboard *Attempts* and failed-orders *Items* counts, are numeric and moved to `'right'`), and `'center'` was dropped from the type with it: a member that type-checks, stamps a class nothing matches, and then renders *left* declares the opposite of what it does. Re-adding it means re-adding the CSS in the same change. `rowLinkDisplay` (`'inline'` default | `'block'`) controls how the first cell's navigation `<a>` participates in layout — pass `'block'` when that cell renders a tall composite, or the `:focus-visible` ring sizes itself from the anchor's own inline metrics and paints across the row's middle (see § Density & Row Heights, listings carve-out). Sorting (#4241): a sortable header renders the shared `SortArrow` (`shared/ui/sort-field.tsx`; the old glyph is removed, so this applies to **every** `DataTable`). The active sort turns the header text accent with a 2 px underline and an arrow that turns 180 degrees for descending, using transform and opacity only; `prefers-reduced-motion` switches the motion off. A column that draws its own sort buttons in `header` (saved-views stacked columns, via `SortField` / `SortStack`) sets `ariaSort` so `aria-sort` stays correct on the `<th>`. Pairs with `@tanstack/react-virtual` when row count ≥ 500. `hideBelow` (per-column, breakpoint-gated hiding) and `expandable` (a per-row accordion detail panel, opened via a leading toggle, `#1620`) are two independent, composable strategies for keeping a wide table usable at narrower widths — `hideBelow` drops non-essential columns outright below a breakpoint, `expandable` keeps every column queryable but moves non-essential fields into a click-to-open detail row instead of hiding them. A table can use either, both, or neither; the orders list (`#1620`) uses `expandable` with no `hideBelow` columns, relying on the table's own horizontal scroll at tablet width for anything that doesn't fit. `expandable` is not currently supported together with `virtualize` on the same table — see the `DataTableExpandable` JSDoc in `data-table.tsx`.

### Status & data surfaces

- Bounded lists (list-overflow audit) - a list that grows with the tenant (one chip per connection, one row per connection or failure signature) never renders whole. `OverflowChips` (`shared/ui/overflow-list.tsx`) shows the first three chips and a `+N more` affordance styled like `CappedBadges`, which opens the full list in a popover; `CollapsibleList` is a native `<details>` with a count for a section that has room. Both show a `.list-search` box past 10 items. A client-side list uses `useClientList` with `ClientListSearch` / `ClientListPager`, which render the same `.list-search` and the same `ListPagination` as a server-paged list. `ListPagination variant="quiet"` is the secondary-button pager for a list inside a panel. `SearchableSelect` adds a filter box over a native `<select>` past 10 options. `DataTableSort` is the controlled-sort type for a page that sorts before it pages. A health or failure table (`.bounded-table`, the Insights panels) follows the `/dev/ui` Structured-error-list language on a `DataTable`: severity is a 3 px tone strip on the row's first cell, counts are plain mono numbers in the tone's ink rather than a pill in every row, row actions appear on hover or focus (always on a touch device), and a new tab, page or sort brings its rows in with one short stagger that `prefers-reduced-motion` switches off.
- `StatusBadge` — tones: `success` / `warning` / `error` / `info` / `review` / `neutral`. Dot + text; never color alone.
- `MetricCard` — label + value + hint + optional sparkline. Severity-tinted via `--kpi--error` / `--kpi--warning` modifiers when the metric carries operational alarm.
- `KeyValueList` — definition list with `120px auto` grid, monospace values where appropriate, inline copy-to-clipboard buttons on hover.
- `DetailSection` (#3096) — one card on a detail page: `--border-default`, `--radius-surface`, `--shadow-xs`, `--bg-surface`, 20 × 24 px inset, and a 12 px / 700 uppercase `--text-muted` title. `tone="hero"` (22 × 24 px) and `tone="actions"` (18 × 24 px) are the mockups' other two insets. Carries no outer margin — the parent stack's `gap` spaces the cards. Distinct from the order page's older unboxed `.detail-section` wrapper.
- `KpiGrid` + `KpiCard density="compact"` (#3096) — a wrapping row of KPI cards on grid tracks (`repeat(auto-fit, minmax(160px, 1fr))`) at the mockups' metric-card scale (16 px inset, 28 px value), for operational boards; the default density stays the Insights headline scale.
- `AccessDeniedState` / `QueryErrorState` (#3096) — a 403 renders as a fact about the session's role, `role="status"`, with no Retry; `QueryErrorState` picks it, a not-found or the ordinary error-with-Retry from one failed read.
- `Alert density="compact"` (#3096) — the mockups' in-card banner (`.hold-banner`): 8 px radius, 13 × 15 px inset, no inset rule, a 14 px title in the tone's own ink. For a notice that sits inside a card.
- `EntityLabel` — **name-first resolver** that takes an internal UUID + entity type and renders human name + monospace ID + copy button. Consumes `useConnectionsQuery` / `useCustomersQuery` / etc. Used on every list row and detail heading where an internal UUID would otherwise leak. `nameTitle` overrides the `title` on the rendered name — pass it whenever the caller SHORTENS what it hands to `name`, or the tooltip shows the shortened form and the full value becomes unreachable to a sighted user (#2089). `copyLabel` / `copiedLabel` mirror `CopyableId`'s and must name what Copy actually writes, which is always the `id`. The copy button also carries `title={id}` so a sighted operator can see the target on a row whose visible identity is something else — deliberately the raw id rather than a mirror of the accessible name, which would make `title` the accessible *description* of a control that already has that string as its name (#2091). `showCopy` (default `true`) suppresses the built-in copy button for a composite that pairs the label with its own copy affordance, so one id never grows two copy controls (#2027). The id-shortening rule is exported as `shortenId(id)` from `shared/ui` so such a composite reuses the exact algorithm instead of growing a second one.
- `CopyableId` — monospace id + copy button. `copyLabel` / `copiedLabel` override the copy button's accessible name, which otherwise defaults to `Copy {id}` and is read out as a spelled-out UUID; a caller that can resolve the id to something human should pass it (`"Copy connection ID for Erli Demo"`, #1996).
- `CopyButton` — the ONE copy-to-clipboard control (#4317); every other copy affordance is built on it and on `useCopy` (`shared/hooks/use-copy.ts`), so no file outside the hook calls `navigator.clipboard`. A flat mono chip (`--radius-control`, `--border-default`): the value, or any node such as a link, then a hairline and a small copy cell. Only the cell copies, so a link inside the chip keeps navigating. Hover or focus warms the cell to the accent and fades the `Copy` label in as an absolutely positioned overlay over the end of the value - it must never change the chip's width, or the table around it reflows. Copying sweeps a `--status-success-soft` fill across the text, draws a tick and swaps the label to `Copied`. `compact` keeps the icon cell only (narrow cells, e.g. the orders Order column), `labelAlways` keeps the label open (the one-time MCP token reveal), `variant="icon"` is the bare cell (bench). A refused clipboard write is reported through `onFailure`, never shown as `Copied`.
- `ConnectionCell` (`features/connections`) — the standard table cell for a connection reference: an optional leading `adornment` + resolved name + shortened, copyable id + an attention-only status note, driven by **one batched `useConnectionsQuery` for the whole page**. The identity is pluggable and per-page: a `channel` renders the cell's first line as a `ConnectionChip` where the platform is the point (Products, #3670), an `adornment` such as a `ConnectionDot` where a carrier is (Shipments), nothing where a dedicated Channel column already carries it (Listings). Never resolve a connection per row (#1996/#2027). Its `connection` prop distinguishes `undefined` (still loading) from `null` (resolved, not found) — coalesce with `?? null` at the call site or a per-row fetch is silently reinstated.

- `ConnectionChip` (`features/connections`, #3670, reversed by #4232) — a connection's channel as ONE clickable chip, the only component that should render connection identity as a chip. **At rest the face shows the name the operator gave the connection** (`e-box`), because two connections of one platform look identical otherwise; a sandbox connection adds a small `SANDBOX` tag on the face so it never reads like its production twin. **The integration slides out on hover or keyboard focus** (`Shoper`, `Allegro (sandbox)`), absolutely positioned so the row never reflows. The face name is capped at 15 rem with an ellipsis and the full text stays in the native `title` (`{name} - {platform}`); the accessible name is name first (`{name}, {platform}`). With no platform label the chip is the name alone. On a device with no hover both parts render statically. A surface that already prints the connection name beside the chip passes `lead="platform"` to keep the platform on the face rather than show the name twice - use it only for that case. The Insights connection-health and system-health tables no longer do: the chip IS the name cell there, so it leads with the name like everywhere else.
- `OrderIdentityCell` (`features/orders`) — the standard table cell for an order reference on any list that shows one: 24 px `ProductThumbnail` + the marketplace order number (shortened past 18 chars, falling back to `shortenId` of the internal id) + first item name and a `+N` line-item chip. Copy writes the **internal** id and says so; the full order number is the line's `title`. Fed from the `orderSummary` projection (#1995) on Shipments and Invoices; `/orders` adopted it in #2091.
- `ProductThumbnail` — 24 px (`sm`) / 32 px (`md`) square with a 6 px radius over `--bg-surface-muted`. Renders the product image (`loading="lazy"`, `decoding="async"`) when `src` is provided, otherwise a monospace first-letter placeholder derived from `name`; falls back to the placeholder on image load error. `alt=""` by default so it stays decorative next to an adjacent name label (`aria-hidden` set on the wrapper); callers pass an explicit `alt` when the thumbnail is the sole label. **Always render a `ProductThumbnail` when a product appears in a list/row** — the placeholder keeps row heights stable while images load and doubles as a visual affordance that the row is a product.
- `RichTextEditor` — WYSIWYG description editor over Tiptap. Its toolbar, document schema and byte counter are all **derived from the destination's declared `DescriptionFormat`** (ADR-046), fetched per connection: a bold button exists because the destination declared `<b>`, and a byte counter appears only where the destination declared a cap. Before the declaration arrives it renders a loading surface (`aria-busy`, with no toolbar at all) — never a default toolbar. A control whose tag the destination *rewrites* (Allegro rewrites italic to bold) carries a lossy note so the operator is not surprised by what publishes. Also exposes a source (HTML) mode; leaving it commits on the toggle. Wires `aria-invalid` / `aria-describedby` like every other control primitive.
- `RichTextView` — read-only render of stored description HTML, sanitized with DOMPurify. The **only** sanctioned `dangerouslySetInnerHTML` in the app (enforced by a `no-restricted-syntax` selector with this file as the sole per-line override). It drops `style` / `class` / `data-*` / `aria-*`, which is deliberately narrower than what storage keeps — arbitrary CSS in an admin page is a UI-redressing vector even where it cannot execute.
- `RawPayloadPanel` — JSON viewer: header with title + byte count + copy button + collapse; syntax-highlighted body (mono font, 12 px, 18 px line-height). Replaces every bare `<pre>` block.
- `Timeline` — vertical timeline with dot + time column + body. Used on order detail, job detail, connection activity.

### Navigation & overlays (wraps Radix headless primitives)

- `Dialog` / `ConfirmDialog` — wraps `@radix-ui/react-dialog`
- `Select` (enhanced) — wraps `@radix-ui/react-select` when native select's options can't carry rich content
- `DropdownMenu` — wraps `@radix-ui/react-dropdown-menu`
- `Tooltip` — wraps `@radix-ui/react-tooltip`. `TooltipAnimatedContent` gives it the dropdown menu's box, row and entrance, for controls that sit beside ones that open a menu (the sidebar's fold button).
- `Popover` — wraps `@radix-ui/react-popover`
- `Tabs` — wraps `@radix-ui/react-tabs`
- `Toast` — wraps `@radix-ui/react-toast`

### Composition patterns

- `PageHeader` — page title + description + actions slot; page content begins ≤ 100 px from viewport top.
- `PageShell` — sidebar (240 px) + topbar (52 px) + main. Enforced structure for every authenticated page.
- `FilterBar` — chip-based filter surface above tables; chips are `{ label: value }` with a remove button each. Paired with `Add filter` affordance at the end. **Implemented (#3507) as composable parts in `shared/ui`**, first used by `/orders` (mockup `docs/plans/mockups/oms-mvp/m4b-orders-filters.html`, live examples on `/dev/ui` → Primitives → Filters):
  - `FilterToggleButton` — "Filters (n) ▾" disclosure (`aria-expanded`/`aria-controls`; count badge hidden at 0).
  - `FilterPanel` + `FilterGroup` + `FilterField` + `FilterRange` — the accordion body: up to four `<fieldset>` columns (2 × 2 below 1280 px) and a footer (`FilterPanelFooter`: hint + "Clear all" / "Hide filters"). **No Apply button** — every control writes the URL immediately.
  - `FilterCheck` / `FilterChecks` — checkbox or radio row with a mono count (text, never colour alone).
  - `ActiveFilterChips` — the `{label: value} ×` row + "Clear all"; renders nothing when unfiltered and moves focus to the next chip (or a fallback) on removal.
  - `QuickFilters` (+ `QuickFiltersLabel`, `QuickFiltersSeparator`) — one labelled row of one-click `Chip` toggles with counts in `.chip__count`.
  - `FilterSheet` + `FilterSection` — the phone bottom sheet (`Dialog` + `.dialog__content--sheet`) with native `<details>` sections whose summary shows the current value.
  - `BareIconButton` (`.button--bare`) — the `×` inside a pill; resets the global button box so a 22 px pill stays 22 px, and grows its tap target with `::after` on a coarse pointer instead of the box.
- `SetupStepper` — horizontal stepper for integration wizards (Allegro, PrestaShop). Per-step validation; next/back/save.
- `BackLink` (+ `PageLayout.backTo`) — retreat-one-level navigation for detail and sub-pages. Rendered via `PageLayout.backTo={{ to, label }}` above the eyebrow, outside `actions` (which is reserved for forward CTAs — Cancel is a form concern, not navigation). Labels match sidebar-nav entry names (e.g. `"Jobs & Logs"`, not `"Jobs"`). The glyph is `aria-hidden` so accessible names read as the bare label. When all three slots are populated the vertical stack is `backTo → eyebrow → title` in that order — anticipate this composition when designing a page; if a tighter header is wanted, omit `eyebrow`. Also composable standalone for non-PageLayout hosts (e.g. the wizard-card back slot, via `className="wizard-card__back"`). Tokens only: `--text-muted`, `--text-primary`, `--accent-focus`.

### Implementation rules

- Prefer native HTML semantics first; wrap them with thin React components.
- Every shared UI component uses `forwardRef` (required for React Hook Form).
- Keep primitives token-driven — no raw hex in component CSS.
- Use `tone` for variant props (not `variant` or `color`).
- Avoid over-generalized APIs; build only the surface the current product needs.
- Use the same primitive in a real page immediately after introducing it — no unused abstractions.

### Buttons

Buttons should support:

- primary actions
- secondary actions
- destructive confirmation actions
- disabled and busy states

Use links only for real navigation. If an element submits, confirms, or mutates state, it should be a button.

### Inputs, Selects, And Textareas

Control primitives should:

- preserve native browser semantics
- share the same spacing, border, and focus treatment
- expose invalid state visually and through `aria-invalid`
- work cleanly with React Hook Form registration

### Status Badge

Status badges use a normalized semantic vocabulary + a mono-caps treatment so they read as a typed label rather than a generic pill (#775).

Tones (the `tone` prop): `success`, `warning`, `error`, `info`, `review`, `neutral`. Optional flags:

- `withDot` — adds a leading tone-coloured dot (color is never the only signal).
- `pulse` — animates the dot for live/syncing states. Implies `withDot`.
- `solid` — high-emphasis inverted variant (Draft, Outbox, internal flags).
- `compact` — slightly tighter padding for inline use inside table rows.

Always include status text — colour and dot are reinforcement, not substitutes.

## External Libraries

**Styled UI libraries are not adopted.** shadcn/ui, MUI, Mantine, Chakra, Ant Design bring visual opinions that conflict with the operator-cockpit direction and the vanilla-CSS / design-token contract. shadcn specifically requires Tailwind, which is explicitly banned.

**Headless libraries are permitted** when wrapped by a project primitive in `shared/ui/` and styled with our own CSS. They contribute behavior and accessibility only — zero visual opinion, zero bundled styles beyond minimal utility classes we can override.

Adopted (FE-002):

| Library | Role | Wrapped by |
|---|---|---|
| `@tanstack/react-table` | table state engine: sort, filter, column visibility | `DataTable` |
| `@tanstack/react-virtual` | row virtualization for large lists | `DataTable` (conditional) |
| `@radix-ui/react-dialog` | modal focus trap, scroll lock, esc | `Dialog`, `ConfirmDialog` |
| `@radix-ui/react-select` | keyboard-navigable combobox | `Select` (enhanced) |
| `@radix-ui/react-dropdown-menu` | menus + submenus | `DropdownMenu` |
| `@radix-ui/react-tooltip` | positioning + hover delays | `Tooltip` |
| `@radix-ui/react-popover` | portal + positioning | `Popover` |
| `@radix-ui/react-toast` | queue + focus management | `Toast` |
| `@radix-ui/react-tabs` | roving tabindex | `Tabs` |
| `cmdk` | headless command menu: keyboard nav, filtering, composable groups | `CommandPalette` |
| `qrcode-generator` | QR module-matrix computation (KOD I invoice verification, #1579) | `QrCode` |

Adopted (#2193, [ADR-046](./architecture/adrs/046-adapter-declared-description-format.md)):

| Library | Role | Wrapped by |
|---|---|---|
| `@tiptap/*` | headless rich-text editing: ProseMirror schema + commands, zero visuals, no shipped CSS | `RichTextEditor` (`shared/ui/rich-text-editor.tsx`) |
| `dompurify` | HTML sanitization before render | `RichTextView` (`shared/ui/rich-text-view.tsx`) |

Two rules apply to the rich-text pair specifically, because both are easy to get wrong from a design brief:

- **The editor's toolbar is not a design decision.** Which marks, blocks and lists a `RichTextEditor` offers is derived at runtime from the destination's declared `DescriptionFormat` (ADR-046) — a control exists because a destination declared the tag, never because a designer picked it. Until the declaration arrives the editor renders a loading surface with no toolbar rather than a default one. Do not add a control to the mockup and expect it to appear.
- **Tiptap ships no stylesheet, and `prosemirror-view`'s optional one is deliberately not imported.** Its functional declarations are transcribed into `index.css` and its one cosmetic `outline` uses `var(--accent-primary)`, so the surface stays token-driven like every other primitive.

**Adding a library requires:** (1) a written rationale in the PR description explaining why the behavior can't be built from native HTML, (2) a wrapping primitive under `shared/ui/` with its own CSS, (3) an update to this section.

## Density & Row Heights

Operators scan, they don't read. Density is budgeted across the product so every row earns its height.

Defaults (FE-002):

| Surface | Row height | Notes |
|---|---|---|
| `DataTable` rows | `36 px` | Dense-but-readable. Hover highlights whole row. |
| Listings identity row | auto, ~60 px | Documented `DataTable` exception (#2023) — 32 px thumbnail + name/badges line + meta line + optional validator message. See the carve-out below. |
| Shared identity row (`OrderIdentityCell` / `ConnectionCell`) | auto, ~60 px | Documented `DataTable` exception (#2086) — 24 px thumbnail + identity line + meta line. See the carve-out below. |
| Orders Status cell | auto, ~144 px | Documented `DataTable` exception (#2310, extended #2342 / #2350 / #2356) — health badge + lifecycle-phase badge + optional stock-at-risk badge + optional hold badge + optional OMS attention badge(s) + optional failure reason, up to six stacked lines. See the carve-out below, including the Wave-2 composition note. |
| Nav items | `28 px` | 6 px vertical padding, icon + label + optional count. |
| Toolbar / filter chip | `28 px` | Same height as nav items for alignment. |
| Quick-filter `Chip` / tag pill | `22 px` | `.chip` and `.order-tag` (#3507). An icon button inside a pill is a `BareIconButton`, never a plain `<button>` (which inherits the 32 px box). |
| Active-filter chip (`.filter-chip`) | `24 px` | `{label: value}` + an 18 px `BareIconButton`. |
| Button `sm` | `28 px` | Default for toolbar buttons, table actions. |
| Button `md` | `32 px` | Default for page-header actions and forms. |
| Input / Select | `32 px` | Never taller. |
| KPI card | auto, ~96 px | Label + value + hint. Sparkline floats top-right. |
| Analytics KPI card (`.status-strip--analytics .kpi-card`, #1990) | auto, ~152 px | Documented carve-out — the six-card sales strip stacks a headline+metric+delta block on top of one-or-more qualifier rows pinned to the card floor by a hairline, provably taller than the ~96 px default. See the carve-out note below. |
| Status banner | auto, ~64 px | Icon + title + message + actions. |
| Fulfilment worklist row (`.fulfilment-worklist-row`, #2410) | auto, ~52 px | Documented carve-out — a two-line identity stack (task id + order id) beside status, a line counter and the server-supplied action strip. See the carve-out note below. |
| `CollapsibleList` summary (`.overflow-accordion__summary`) | `36 px` | Same as a `DataTable` row, so a folded list sits flush in a table-density surface. |
| Analytics trust-header row (`.trust-header__row`) | auto, ~52 px | `var(--space-3) var(--space-4)` padding. Per-connection freshness list, denser than a status banner because it repeats per row. Collapses to one column, auto height on mobile. |
| Who-decides question row (`.who-decides-row`, #2354) | auto, ~76 px | Documented **non-`DataTable`** carve-out — question + answer + why-line + optional extras + badge. See the carve-out below. |
| Sales-document market row (`.sales-document-market-row`, #2540) | `4.25 rem` min | Settings list row, not a `DataTable` row. Status dot + market identity (name + meta line) + outcome (headline + optional reason line) + one action, in a 4-column grid; the floor keeps a one-line row the same height as a row carrying a reason, so the list does not step as rows resolve. Collapses to a single column, auto height below 768 px. |
| Source pricing rollup row (`.pricing-rollup__row`, #3150) | auto, ~52 px | Documented **non-`DataTable`** carve-out — a read-only two-line row on a SOURCE connection's page: destination name + `Manage` on the first line, the rule summary on the second. `var(--space-3)` padding, `var(--space-2)` between the lines. Not a `DataTable` row because the list is a settings summary of at most a handful of destinations, with one action each. |
| Price-changes queue mobile card (`.price-changes-queue` `tbody tr` below 768 px, #3223) | auto — content-driven, no measured figure | Documented **non-`DataTable`** carve-out — below 768 px each `<tr>` becomes a two-column CSS-grid card: checkbox, product identity, four labelled blocks, action footer. Desktop and tablet keep the scrolled full table, which has no entry here yet (#3147's debt). See the carve-out below. |
| Orphan-returns worklist row (`.orphan-returns-worklist__row`, #3081) | auto, content-driven | Documented **non-`DataTable`** carve-out — a flex row (wraps at phone width) pairing the return's mono-text external id with one primary `Link` action. Not a `DataTable` row: each group is a short, unpaginated worklist (a bounded server-side read or a client-side scan of at most `RETURNS_MAX_LIMIT` rows), not a sortable/filterable table. See the carve-out below. |
| Saved-views columns panel row (`.sv-colrow`, #4241) | `28 px` field row, `48 px` on touch | Documented non-`DataTable` carve-out: checkbox + label + move buttons. A field of a stacked column (`.sv-colrow--sub`) is `28 px`; under `pointer: coarse` rows are `48 px` with a `44 px` label hit area. |
| Saved-views drag grip (`.sv-grip`, #4241) | `24 px` (`44 px` on touch) | Dragging is never the only way: every row also has move up/down buttons (WCAG 2.5.7). |
| Saved-views strip (`ViewsBar`, `.sv-strip`, #4241) | tabs `28 px`, `44 px` on touch | Built-in and pinned views as tabs, the rest in a "Views" disclosure. |

Never introduce a row height that isn't on this list without updating the guide first. Variability across surfaces is the primary way a cockpit feels amateur.

**Documented carve-out — the listings identity row (#2023).** `/listings` is a *cockpit* row, not a label row: a `ProductThumbnail size="md"` (32 px) sits beside a two-line stack (name + lifecycle badges, then a `SKU · EAN · offer-ID` meta line), plus an optional validator-message line when the marketplace rejected the offer. That is provably taller than the `36 px` default, and the first column carries a `min-width: 28rem` floor so the stack never wraps into a third line. It stays on the `DataTable` primitive (unlike the picker rows below, which aren't `DataTable` at all) and it keeps the density posture — nothing decorative is added, every line is a fact an operator scans for — it just takes its height from content instead of the table default. **This carve-out is for the listings identity cell specifically; a new table wanting a tall row needs its own entry here, not a silent reuse.**

Two mechanical consequences worth knowing before copying the pattern:

- The row link must be `rowLinkDisplay="block"` (see the `DataTable` catalog entry). An inline anchor sizes its focus ring from its own line-box metrics, so around a tall composite the ring paints a band across the row's middle instead of enclosing it.
- Only the unbounded field gets a hard character cap. Capping *every* meta field ellipses a routine 20-char SKU on a wide desktop; `flex: 0 1 auto` + `min-width: 0` already truncates each field under real pressure.

**Documented carve-out — the analytics KPI card (#1990).** The six-card sales KPI strip (Revenue, Orders, Order value, Units, Returns & refunds, Cancellations) carries a richer anatomy than the default KPI card: a headline+metric+delta stack plus one or more qualifier rows, each qualifier separated by a hairline (`.kpi-card__qualifier`, `border-top` + `padding-top: var(--space-3)`) and pinned to the card floor via `margin-top: auto`. That composition doesn't fit in ~96 px, so `.status-strip--analytics .kpi-card` sets `min-height: 9.5rem` (152 px) — every line is a fact (a definition, a value, a comparison basis), nothing decorative padded in to hit a number. The strip also runs a 3-column desktop grid (`.status-strip.status-strip--analytics` at ≥1024px) rather than the general dashboard `.status-strip`'s 4-column, because 6 cards divide evenly into 2 rows of 3 rather than an uneven 4-then-2 — see the parity matrix entry below (2×3 desktop, not the generic KPI strip's 1×4). This carve-out is for the analytics KPI card specifically; a new strip wanting either the taller card or the 3-column grid needs its own entry here.

**Documented carve-out — the fulfilment worklist row (#2410).** `/fulfillment` groups its rows into
lanes (location × delivery method) rather than rendering one flat table, so it is **not** a `DataTable`
at all — a `DataTable` renders one ungrouped body, and the lane heading is the thing an operator scans
to. The row is a four-column CSS grid: a two-line identity stack (task id over order id), the status
group (hold badge or orchestration status, plus the state · handshake line), a line counter, and the
action strip built from `supportedActions`. Two lines of identity is what makes it ~52 px rather than
the 36 px table default — the same reason the identity carve-outs above take their height from content.

Mechanics worth knowing before copying it:

- **Both surfaces render, and the breakpoint is CSS.** `.fulfilment-worklist__desktop` and
  `.fulfilment-worklist__cards` are both in the DOM; a `max-width` / `min-width` pair hides one. That is
  the `DataTable` `cardView` mechanic reproduced by hand (the lane grouping is what rules `DataTable`
  out), and it is what lets a test assert the two surfaces show the same set of tasks. Each `display:
  none` MUST stay inside its own `@media` block — hoisted out, the desktop grid renders on a phone or
  both surfaces render at once — and a test asserts exactly that by brace-counting the media blocks.
- **No leading control, and no frozen pane**, so neither the `vertical-align` heuristic nor the
  frozen-pane narrowing above applies here.

**Documented carve-out — the shared identity row (#2086).** The five lists that answer *which order is this* and *which connection did it come from* render those facts through two shared cells — `OrderIdentityCell` (24 px `ProductThumbnail` + order number/id line + item-name/`+N` line) and `ConnectionCell` (adornment + name line + shortened-id/status line). Either one makes the row two-line, so a table adopting them takes its height from content, same as the listings row above and for the same reason: every line is a fact an operator scans for.

This entry exists because the listings carve-out explicitly refuses to cover a second table. It is deliberately **one entry for all five lists** (Shipments #2089, Invoices #2090, Orders #2091, Products #2092, Customers #2093) rather than one per page — the whole point of #2086 is that these rows are the same row.

**Extended by #3533 — a third line, orders only.** `OrderIdentityCell`'s optional `tags` prop renders `.orders-tags-line` as a THIRD line below the item-name/`+N` line, on the Orders list only (Shipments, Invoices, Products and Customers pass no `tags` and are unaffected — the prop is optional precisely so the other four consumers of the shared cell stay two-line). At most 2 `OrderTagChip`s (`--sm` variant, 18 px) plus a `+N` overflow chip, matching the row-height budget the Status cell's four-line ceiling already established. Tags are **not** a status: they render in the identity column, never the Status group, and never affect `OrderHealthValues` or its KPI partition (`docs/architecture-overview.md § 6 Listings` — the same non-partitioning-field rule `salesDocumentBlocked` and `taxRateConflict` already follow). No alignment change: `.orders-table td` already top-aligns every cell, so a row with tags simply grows from content like every other multi-line cell on this table.

**Documented carve-out — the orders Status cell (#2310, extended #2356).** The #2086 entry above covers the *identity* column; this one covers a different column on the same table, which is why it is a separate entry rather than a widening of that one. `.orders-cell-stack` in the orders Status cell is a vertical stack, and the ADR-059 lifecycle phase is appended **inside** it, so a row that carries both a phase and a sync-failure reason renders health badge / phase badge / reason — three lines where two was previously the worst case, and the column can now set the row height on its own rather than only the identity cell doing so.

**#2356 makes four the worst case**: the OMS inert-state badge (§ 4 of the Wave-2 spec — *what OpenLinker stopped deciding*) is appended into the same stack between the phase badge and the failure reason, so a row carrying a phase, an inert state and a sync failure renders health / phase / attention / reason. That is the ceiling by construction, not by convention, and the mechanism is worth naming because `.orders-cell-stack` is `flex-direction: column`: the attention entries are keyed by producer and an order can carry more than one, so `OmsAttentionBadges` renders them inside its own `.data-table__badge-row` (a wrapping flex ROW). Returning bare sibling spans into that column would make each producer its own line and the ceiling five, not four. No alignment change is needed and none was made: `.orders-table td` already top-aligns every cell (see the bullet below), so the taller column lands on line 1 at any row height. Anything that would add a **fifth** line needs its own entry here. Kept as a stack rather than nesting the phase inline beside the health badge (a `ds-row`): the two are orthogonal partitions, and putting them on one line reads as one compound status, which is precisely the reading ADR-059 exists to prevent. The three lines are each a fact an operator triages on, so the row takes its height from content in the usual way. Note this interacts with the vertical-alignment rule below — `.orders-table td` already top-aligns every cell, so no further change is needed for the taller column.

**Extended by #2350 — a fourth line.** The reservation-shortfall badge (§ Order-row signal placement) is appended to the same `.orders-cell-stack`, so the worst case is now health / phase / stock-at-risk / reason: four stacked lines, ~96 px. Recorded here rather than left to be discovered because this section's standing instruction is to update the guide before the row height moves. It needs **no CSS change** — the stack and the `.orders-table td` top-alignment already handle it, and the badge is `compact`. The worst case stays rare by construction: a shortfall badge only appears on an order the master has actually gone short on, and the phase renders neutral on an ordinary row, so a four-line Status cell means four genuine facts rather than decoration.

**Wave-2 composition note (#2342 / #2350 / #2356) — the ceiling is six, not four.** The two paragraphs
above were written on separate branches and each measured its own worst case honestly *in isolation*; body A's
hold badge (#2342) never updated this table at all. `.orders-cell-stack` is `flex-direction: column`, so every
direct child is its own line, and the merged cell has six of them: health / phase / stock-at-risk / hold /
attention / reason. Neither paragraph's "four is the ceiling by construction" survives the composition, and
#2356's own standing instruction — *anything that would add a fifth line needs its own entry here* — is what
this note discharges. The mechanism #2356 describes still holds and is what stops it being worse: multiple
attention producers wrap inside `OmsAttentionBadges`' own `.data-table__badge-row`, so they contribute one line
rather than one per producer.

Two caveats, stated rather than buried. The **~144 px is extrapolated, not measured**: this table's own two
data points for the cell (three lines ~72 px, four lines ~96 px) give a 24 px cadence, and six lines at that
cadence is 144 px — confirm it against a real six-line row before relying on the figure. And #2350 and #2356
each described *itself* as "the sixth badge vocabulary", which cannot both be true. The ordinals have since
been dropped from this section's prose entirely, rather than renumbered: an ordinal written into a sentence is
a count that goes stale the next time a body adds a vocabulary, which is exactly how two bodies came to claim
the same one. Each decision now names itself and its reasoning; nothing counts them. The worst case stays rare by construction — it needs an order that is
simultaneously short on stock, on hold, carrying an inert state and failing to sync — but it is reachable, so
it is documented.

Mechanics that differ from the listings carve-out, and why:

- **The body caps are px, not a `min-width` floor**: `.order-cell__body` at 250 px (matching `.orders-items-line`, which governs its own second line) and `.connection-cell__body` at 220 px. A column flex container with `align-items: flex-start` sizes each child to its own content, so without a cap the children's existing ellipsis can never fire and one long value widens the column instead.
- **A frozen-pane narrowing is per-table, never inherited.** Shipments caps its frozen Order body at 11 rem below 1280 px (`.shipments-table .data-table__sticky-col .order-cell__body`): at exactly 1024 px the persistent sidebar appears *and* its Connection column un-hides, leaving 720 px, and its frozen cluster is Status — carrying a 32ch error string — plus Order. That figure describes **that** pane and no other. It was originally keyed on `.data-table__sticky-col` alone and silently caught Orders, whose frozen pane is a 36 px expander plus a checkbox (#2091); Products also freezes two columns. Scope any such cap to the table that measured it, positively — a `:not()` exclusion list reproduces the same trap, because the next frozen page inherits a figure measured elsewhere unless it remembers to opt out.
- **A shared cell's own cap is a budget for a specific adornment; re-measure it if you pass a different one.** `.connection-cell__body`'s 220 px was measured for an adornment that is absent or a 14 px `ConnectionDot`. Products passes a `.channel-pill` — mono text, ~100 px for `WooCommerce` — leaving the connection *name* ~113 px, about 17 characters, which is enough for two same-platform connections to ellipsise to the same string and stop discriminating on the axis the line exists for. Widen per page (`.products-table .connection-cell__body`), positively, the same way a frozen-pane narrowing is scoped — and size it so the names *diverge* inside the budget, not so one of them exactly fits.
- **A tablet fold adds a line to a host cell, so re-run the height question at that width.** #2094 relocates the Connection fact into an adjacent cell below 1024 px on Products, Shipments and Invoices rather than letting the `hideBelow: 1024` column drop it — the pattern `.orders-order-channel` established. The cost is not uniform and is not free: Shipments absorbs it (the identity cell was already the tallest thing on the row), Products nearly does, and **Invoices grows from ~65 px to ~83 px** because at tablet its Regulatory, Clearance-ref and Connection columns are all hidden and nothing else on that row is multi-line. That also flips Invoices into the align-the-whole-row branch — `td:first-child` was correct only while the identity cell set the height.

  Two mechanics the fold makes non-optional: the host must supply a **definite width** (`max-width` + `> * { max-width: 100% }`), or the fold's ellipsis can never fire and one long connection name widens the column at exactly the width where the table is already scrolling; and the fold's visibility query must be the **exact complement** of `.data-table__cell--hide-below-1024`'s, which is guarded by a stylesheet-reading test rather than by prose, because a one-pixel drift shows the fact twice or loses it in the gap and no unit test would notice.

  Use `display: none`, not `visibility: hidden` — for a *layout* reason. Both drop out of the accessibility tree; only `display: none` also stops the hidden copy reserving a phantom line at the other breakpoint.

- **Before capping a cell inside a frozen pane, check its siblings.** Capping the identity body alone achieves nothing where an uncapped sibling in the same stack sets the column width — on Orders the channel fold (~200 px) and a `nowrap` Retry button did exactly that, so line 1 ellipsised beside empty column space. And capping the stack instead is not automatically safe: a sibling whose text child declares no `overflow`/`text-overflow`/`min-width: 0` will *overflow* the sticky cell rather than truncate, bleeding over the next column.
- **`rowLinkDisplay="block"` applies only when the table actually linkifies its first cell.** `DataTable` sets `linkifyFirstCell = Boolean(href) && !expandable`, so a table using `expandable` with no `rowHref` — Shipments — never wraps the cell in an anchor and must NOT pass it. The listings consequence is not universal; check which interaction model the table uses first.
- **Every leading control needs `vertical-align: top` — and so does the identity cell, if anything else on the row is taller.** `.data-table td` is `middle`, so at ~60 px a 24 px expander or a 13 px checkbox centres opposite the gap between the two identity lines rather than the identity it belongs to. Alignment only, never a `padding-top` nudge: the cell already inherits the table's vertical padding, so top-aligning lands the control on line 1 at every row height, while a padding tuned for one height misaligns the other tables.

  What differs per table is *scope*, and the epic ended up with three shapes because the row height is not always set by the identity cell:
  - **Products** — `.products-table td` (all cells, #2092). Same shape and same reason as Orders, reached independently from the heuristic rather than copied: its `ConnectionCell` is ~40 px while Stock (value + badge + `reserved N`) is ~56 px and the merged money column ~51 px — either dominates on its own, and both are unconditional. Its leading expander is already covered by Shipments' global rule; the select checkbox in the *second* cell is not, and gains line-1 alignment from the table-wide rule. Note the cells are top-anchored *composites*, not all literally `.products-cell-stack` (the Product cell is `.product-row`, Source is `.connection-cell`), so re-walk the columns if you add one.
  - **Shipments** — `.data-table__row--expandable .data-table__expand-cell` (global). The identity cell is the tallest thing on a *normal* row, so `middle` and `top` coincide for it — but on a **failed** row `ShipmentStatusCell` stacks badge + error message + error time (~3 lines) and sets the height instead, so the identity centres against it. Applying the heuristic below to that row says "align the whole table"; it is a known, unfixed exception rather than a counter-example to the rule.
  - **Invoices** — `.invoices-table td:first-child` (no `expandable`, so the first cell is the checkbox).
  - **Orders** — `.orders-table td` (all cells). Its money column stacks four items, ~70-85 px against the identity's ~37 px, so top-aligning the *controls* alone would still leave the identity centred and the row reading at three different heights. Every cell on that page is a stack, so `top` is right for all of them.
  - **Customers** — `.customers-table td` (all cells, #2093). The interesting case, because it has **no leading control at all**: no expander, no checkbox. Adopting `ConnectionCell` made its Source column (~2 lines) the tallest thing on the row, so the heuristic's "another column sets the height → align the whole row" branch is what applies; the "align the leading control" branch has nothing to point at. Its `Customer` cell is one line on a named row and a two-line stack on a nameless one, so it is also the table where centring is visibly wrong in only *some* rows.

  Pick by asking what sets the row height. If it is the identity cell, align the leading control. **If the table has no leading control and every cell is single-line, do nothing** — reaching "nothing to do" by elimination is correct, not an oversight. If it is another column, align the whole row — *including* when there is no leading control, which is Customers (#2093): the missing control removes the narrower fix, it does not remove the misalignment. Before #2093 Customers really was the "do nothing" case, single-line throughout; adopting a two-line shared cell moved it into the row-wide branch, and that transition is the thing to watch for when a table gains one of these cells.

  One mechanical trap when you write the rule: `DataTable` hardcodes the `<table>` class and puts the caller's `className` on the **container** div, so a page-scoped rule is a *descendant* match (`.orders-table td`) and ties on specificity with `.data-table td { vertical-align: middle }`. It wins by source order alone. Author it **after** that rule in `index.css`, or it silently loses.
- **Hosting one of these cells in a card `title` slot** (the mobile branch) puts it inside `<strong>`, so the meta line must not inherit the emphasis — `.orders-cell-sub, .orders-more-count` pin `font-weight: 400` (the `+N` chip inherits the emphasis too).

A table carrying one of these cells declares its row shape so the loading state reserves the same height (#2538, closing #2152): `DataTableColumn.lines` says how many text lines a column's cell renders at its tallest, and `DataTableSkeleton` stacks that many bars and takes the tallest column on the row. Declare it on the column that SETS the height, not on every column - on Orders that is the money column at four stacked items, not the two-line identity cell. `rowAction` reserves a control's height on every row, because a table where only some rows carry an action must not resize when it turns out that they do. The skeleton's `36 px` is now a floor rather than a fixed height, so a single-line table is unchanged.

**Documented carve-out — the who-decides question row (#2354).** `/settings/who-decides` renders its seven rows as a CSS-grid definition list (`.who-decides-row`), not a `DataTable`, and that is the carve-out: the only column cheap enough to hide at a breakpoint is the **why-line**, which spec § 3.3 calls "the whole point of the table" — an answer with no reason is a configuration dump. A `hideBelow` on it would delete the feature on mobile, so the row reflows to a single column at ≤ 768 px instead and never drops a fact. The other reasons `DataTable` is the wrong primitive here are secondary but real: seven fixed rows with no sort, no pagination and no row link, carrying per-row content a table cell does not model well (a link out for A7, a locked note for A6, a list of named connections on an ambiguous row).

Height is content-derived like the identity-cell carve-outs above — question line, answer line, why-line, an optional extras line, and a badge — and the density posture is unchanged: every line is a fact an operator scans for. **This entry is for the who-decides row specifically**; another page wanting a non-`DataTable` list needs its own entry rather than a silent reuse.

**Selection-list rows are governed separately.** Multi-select picker rows inside a modal (e.g. the offer-creation product picker, `.offer-product-picker__prow-main` / `.offer-product-picker__vrow`, #1754/#1779) are *not* `DataTable` rows and are intentionally taller than 36 px: the whole-product checkbox carries a ≥ 44 px tap target (touch parity with the full-width variant-row hit area) and each row pairs a thumbnail with two text lines. They inherit the density posture but pick their own height from content + the tap-target floor rather than the table default; don't force them onto the `36 px` row.

**Documented carve-out — the sales-document cell (#2507).** The `/orders` money cluster (total, payment, document, created) gains one line for the sales document, replacing the `+ Issue invoice` button that sat in the payment line. That line is **one line at every state**: a 16 px kind glyph, one word for the state, an optional tick or live dot, and an optional duplicate count. Everything else — document number, provider, the authority answer, the persisted held reason, a duplicate warning, and any action — lives in a popover opened from the cell. This carve-out exists because the first design stacked all of it in the cell and produced a five-line panel inside a table column.

Three mechanics are load-bearing rather than incidental:

- **The word is the most ACTIONABLE fact, not the document status.** An invoice the authority rejected reads `KSeF rejected`, not `Issued` beside a red dot. A dot alone would make colour the only carrier of the thing that needs work, which the rule above forbids.
- **The popover must escape the table's scroll container.** `.data-table__container` sets `overflow-x: auto`, which also computes `overflow-y`, so an absolutely positioned panel opened from a cell is clipped by it — reproduced while building the mockup, where the panel was cut off at the table edge. Render it through a portal, or with fixed coordinates from the trigger rect clamped to the viewport, and close it on scroll and resize.
- **No pill for the document.** The row already carries `Synced`, a shipment badge and `Paid`. A fourth and fifth pill is a rash, so the document is a glyph plus a coloured word — which is also why the colour rule above had to be written down.

Three primitives support it and belong in `shared/ui`: `DocumentKindGlyph` (a distinct silhouette per kind — a folded page for an invoice, a till slip for a receipt — carrying its own accessible name, since kind is an entity axis and must never take a status hue), `DocumentHeadline` (the same glyph-and-word treatment at reading size, used by the order-detail panel so the panel and the list describe one document identically), and `DocumentLifecycle` (a short horizontal trail for an invoice's two persisted axes). The trail renders **one step per stored state and no more** — an earlier attempt narrated three fiscal-printer phases OpenLinker cannot observe, and a fiscal receipt has no second axis so it gets no trail rather than a padded one.

Gap this carve-out depended on, now closed: `DataTableSkeleton` used to render fixed 36 px rows, so a table using this cell grew on load - measured at ~61 px skeleton against 65-100 px loaded. Tracked as #2152 and closed by #2538, which made the 36 px a floor and had the skeleton read `DataTableColumn.lines`; a table adopting this cell must declare `lines` on the column that sets the height, or the growth comes back.

**Documented carve-out — the price-changes queue mobile card (#3223).** Below 768 px `/price-changes`'s
review queue stops being a table: `tbody` becomes a flex column of cards and each `<tr>` a two-column CSS
grid — the selection checkbox in column 1, the product identity beside it, then one `data-label`-ed block
per remaining column stacked full width, then the action strip as a full-width footer. It is registered as
a **non-`DataTable`** row for the same reason `.who-decides-row` and `.sales-document-market-row` are: it
is a row shape with its own composition and its own height, and this section's standing instruction is to
register one before shipping it.

Four things are worth knowing before copying it:

- **No height is quoted because none was measured.** The card takes its height from six stacked blocks, and
  how many of them wrap depends on the connection names and price strings in the row. What is fixed is the
  tap-target floor below, not a row height — so this entry registers the SHAPE, and anyone quoting a number
  should measure it first.
- **The 44 px floor is applied per control and is keyed on WIDTH.** The global `≥ 44 px` rule fires under
  `(hover: none) and (pointer: coarse)` — a POINTER test — so a 767 px desktop window gets nothing from it,
  while § Responsive's requirement is unconditional. The branch therefore raises the action button *and* the
  selection checkbox itself. The two per-card links stay uncovered; that is inherited from the global rule,
  not introduced here.
- **The desktop row treatments have to be neutralised by name, never by a reset.** `tbody td { border: 0 }`
  is specificity (0,2,2) and every `tr.is-<state> td` rule is (0,3,3) — a media query adds none — so the
  group-start hairline, the grouped accent (a `box-shadow`, which no `border` value clears at any
  specificity) and the resolved/flagged tints each need an explicit override inside the branch. The two
  tints additionally move from the cell to the card, or they paint per-cell rectangles with the card's own
  surface showing through the grid gutters, on exactly the rows an operator triages.
- **It is hand-rolled rather than `DataTableCardView`** because the primitive hard-codes its `<tr>` classes
  with no per-row hook, and this table hangs both its grouping treatment and its `data-state` handles on the
  row element. The migration is tracked as #3237 and is blocked on the primitive, not merely unscheduled.

**Documented carve-out — the orphan-returns worklist row (#3081).** `/returns` renders two named
groups ("Needs an order", "Waiting for your OK"), each a short list of `.orphan-returns-worklist__row`
entries — a return's mono-text external id beside one primary `Link` to its detail page. It is
registered as a **non-`DataTable`** row for the same reason `.who-decides-row` and
`.sales-document-market-row` are: it is a row shape with its own composition, and this section's
standing instruction is to register one before shipping it.

Two things worth knowing:

- **It is content-driven, not a fixed height.** `display: flex; flex-wrap: wrap` lets a long
  `externalReturnId` (`min-width: 0; overflow-wrap: anywhere` on the id span) wrap onto its own line at
  phone width instead of compressing the action beside it, so no single row-height figure applies.
- **The action's 44 px tap-target floor is width-keyed, matching the price-changes queue precedent
  above.** `.button--sm` is 28 px, and the global `(hover: none) and (pointer: coarse)` rule covers a real
  phone but not a narrow desktop window, so `@media (max-width: 767px) { .orphan-returns-worklist__row .button { min-height: 44px } }`
  raises the row's one control at any viewport § Responsive actually asks for.

Registered selection-row surfaces:

| Class | Height | Why |
|---|---|---|
| `.offer-product-picker__prow-main` / `__vrow` (#1754/#1779) | auto, ≥ 44 px | thumbnail + two text lines; checkbox tap target |
| `.category-search-results__item` (#2075) | `min-height: 44px` | category name + its root→leaf breadcrumb + a Select action, in the category pickers' search results |

The category-search row takes the same `≥ 44 px` tap-target floor and, below 767 px, **stacks** (`flex-direction: column`) rather than truncating: the breadcrumb is the only thing that makes a hit from an unvisited branch intelligible, so squeezing it to keep one line would defeat the row's purpose. It shares `var(--radius-control)` with `.bulk-editor__catpick-item`, the drill-down row it swaps places with in the same modal slot.

### Saved views styling (#4241)

The saved-views CSS is one block of `index.css` under a feature-scoped `sv-` class prefix, plus `.sort-field` / `.sort-arrow` for the shared sort affordance. Conventions:

- Every custom control opts into `.sv-reset` first: a bare `<button>` carries the global primary-orange style, whose `:hover` / `:active` out-rank a plain class.
- Motion animates transform and opacity only, and all of it is switched off under `prefers-reduced-motion: reduce`.
- Touch targets are 44 px and keyed on the pointer (`@media (pointer: coarse)`), not on width; on touch the move buttons are always visible.
- Reordering columns and fields works by drag (grip) and by the move up/down buttons, the non-dragging alternative WCAG 2.5.7 requires.

## Responsive

Desktop (≥ 1024 px) is the design anchor. **Mobile (≤ 767 px) and tablet (768–1023 px) are first-class** — operators should be able to triage failures from a phone off-hours and from an iPad on the shop floor.

Breakpoints (defined in `index.css`):

```css
/* Mobile-first. Layer desktop styles inside min-width queries. */
@media (min-width: 768px) { /* tablet */ }
@media (min-width: 1024px) { /* desktop */ }
```

**A `max-width` complement is fractional, and the `.02` is load-bearing (#2388).** Where a rule has to
be written as the *lower* half of a band, its bound is `max-width: (N - 0.02)` — the spellings already
in `index.css` are `479.98px` / `767.98px` / `1023.98px`, and `DataTable`'s own card/table switch
reads `(max-width: 767.98px)`. A rounded `max-width: 768px` **matches at 768 px**, so it overlaps the
tablet `min-width: 768px` band by exactly one pixel: at that width the rounded rule is in its mobile
branch while every table on the page is in its desktop one. `.who-decides-row` shipped that way and
was measured doing it, which is why `who-decides-styles.test.ts` now asserts the row's query equals
`.data-table__cell--hide-below-768`'s rather than a hardcoded string — a component follows the
primitive if the house breakpoint ever moves.

When checking a boundary, read the branch off `matchMedia` rather than inferring it from a rect: a
classic scrollbar makes `documentElement.clientWidth` ~15 px narrower than the width media queries
evaluate against (768 vs 753 measured), which at a boundary inverts the answer.

Parity matrix — what changes across sizes:

| Surface | Mobile (≤ 767) | Tablet (768–1023) | Desktop (≥ 1024) |
|---|---|---|---|
| Nav | drawer · hamburger trigger in topbar | drawer *or* persistent rail | persistent 240 px sidebar, foldable to a 56 px icon strip |
| Topbar | logo + hamburger + search icon + user | full minus workspace crumb | full |
| Tables | **card view** (one card per row, key columns stacked) | full table, scrolled horizontally within its container as needed | full table |
| Detail pages | single-column stack | 1-col or 60/40 split | 65/35 grid |
| KPI strip | 1 × 4 vertical | 2 × 2 grid | 1 × 4 horizontal |
| Analytics KPI strip (6 cards, #1990) | 1 × 6 vertical | 2 columns × 3 rows | 3 columns × 2 rows — see the analytics KPI card carve-out above |
| Orders status segments (6 cards, `.orders-segments--6`, #3507) | **horizontal scroll-snap strip** (cards 9.5 rem) — documented departure below | 3 columns × 2 rows | 6 columns × 1 row (≥ 1280 px), 3 × 2 below |
| List filters (`FilterBar` parts, #3507) | search 100 % + "Filters (n)" opening a **bottom sheet**; chip rows scroll horizontally | as desktop | search · "Filters (n)" accordion panel · active chips · quick-filter row |

**Documented departure — orders status segments on a phone (#3507, DEC-8).** Six full-width KPI
cards stacked vertically pushed the first order ~600 px down on a 390 × 844 screen, before any
filter. The six partition cards become one horizontally scrolling, snap-aligned strip instead
(still `aria-pressed` buttons, still the `health` filter), so the first order row is visible
without scrolling. Other KPI strips keep the vertical stack.
| `MetricCard` | full width | 2-col grid | 4-col grid |
| Forms (single-column) | `max-width: 100%` | `max-width: 560 px` | `max-width: 560 px` |
| Raw payload panel | collapsed by default | as desktop | as desktop |
| Complex editors | **read-only + "open on desktop to edit" hint** | full interactive | full interactive |
| Wizards | one step per screen, stepper collapsed | full | full |

**Documented departure — the automation composer (#2365)** stays **fully interactive at 375 px**
rather than taking the *Complex editors* row's read-only + "open on desktop to edit" affordance. The
composer is overwhelmingly closed-vocabulary selects (trigger, action, condition field, hold reason)
plus three short text fields — a *configuration* surface, far closer to the picker modal below than
to category mappings or raw-JSON editing, which are the cases that row was written for. It stacks to
a single column below 768 px with ≥ 44 px targets. Like the picker, it never shows an "open on
desktop" hint, because there is nothing it refuses to do at that width.

**Documented departure — the offer-creation product picker modal (#1754/#1779)** folds into a two-step wizard (step 1 = product list, step 2 = selection review + connection + Continue) at **both** mobile *and* tablet width (≤ 1023 px), rather than staying "full interactive" at tablet as the *Complex editors* / *Wizards* rows above would suggest. This is deliberate: the modal's side-by-side list + review rail needs two comfortable columns, which only desktop (≥ 1024 px) affords; on an iPad the two-step flow is more usable than two cramped columns. Unlike the "complex editors" rule, the picker stays **fully interactive** at every width (it is a selection surface, not a data editor), so it never shows an "open on desktop" hint.

**Documented departure — the fulfilment board's metric row and the task detail (#3096).**
The board's three metric cards sit on `KpiGrid` (`repeat(auto-fit, minmax(160px, 1fr))`,
the mockup's `.metric-row`) rather than the *KPI strip* row's 1 × N vertical stack: at
390 px that is two cards and one beneath, of equal height, where the old wrapped flex
row overlapped the lanes below it. The task detail is the *Detail pages* row's 65/35
grid at ≥ 1024 px and one stack below it, in a fixed mobile reading order (hero →
holds → lines → packer → shipment → sales document → payment → details → actions); its
cards keep the mockup's 20 × 24 px inset down to 480 px and take the mockup's mobile
16 × 20 px below that, and its two-column facts grid stays two columns at every width,
as the mockup's phone render has it.

Rules:

- **No horizontal scrolling** at any breakpoint except inside `RawPayloadPanel` and a table's own column-overflow area (`.data-table__container`, `overflow-x: auto` — both the virtualized scroller and the plain container). That container also carries **`position: relative`**, and it is not decorative: `overflow` clips only a descendant the box is a containing block for, so while the container was `static` every `position: absolute` descendant — `.sr-only` labels, sitting at their static x inside the wide table — escaped it and extended the *document's* scroll area (#2388, measured on `/orders` at 768 px: `scrollWidth` 947 vs `clientWidth` 768, the page really scrolling ~180 px onto blank space, with **no visible element** overflowing to point at it). Dense tables (e.g. an 8-column invoices list) grow to their natural content width and scroll horizontally within that container rather than crushing columns; simple 2–4 column tables stay at `100%` width with no scrollbar since their natural width never exceeds the container. `RawPayloadPanel` also scrolls vertically when content exceeds its `max-height` cap (#390).
- **Tap targets ≥ 44 px** on mobile for every interactive element (`.btn--sm` grows to 36 px min on touch; icon buttons to 40 px).
- Text must remain readable at `13 px` body — no shrinking below that on mobile.
- Status banners stack their action buttons below the body on mobile instead of pushing off-screen.
- Every phase PR captures after-shots at **three widths**: 360 × 812, 768 × 1024, 1440 × 900.

Interactive editing on mobile is out of scope for this refactor. Category mappings, connection wizards, and raw JSON editing all show a "Open on a desktop screen to edit" affordance below 1024 px — the view is still readable, just not editable.

## Tables

Tables are primary UX elements in OpenLinker.

Tables should support:

- dense but readable rows
- clear status visibility
- sorting
- filtering
- row-level actions
- bulk actions
- fast navigation to detail views

Prefer tables and structured lists over dashboard-style card grids for operational data.

For dashboard and queue views, introduce tables early instead of relying on summary cards alone.

MVP `DataTable` expectations:

- typed column definitions
- accessible table semantics
- dense but readable rows
- status badge support inside cells
- row-level action cells where needed
- empty-state support

Defer advanced grid behavior until real workflows justify it.

## Forms

Forms should be:

- concise
- sectional
- step-based for setup flows
- explicit about validation and next steps

Avoid very large single-screen setup forms. Integration onboarding should prefer step-by-step flows.

MVP form pattern rules:

- keep validation schemas colocated with the feature
- use `react-hook-form` with `zod` as the default pattern
- use `FormField` to connect label, control, description, and error state
- render field-level errors consistently
- render form-level validation or API errors through a shared summary or alert pattern
- use confirm dialogs for destructive resets or irreversible actions
- use toast feedback for transient mutation success or non-blocking feedback

## Status Language

Important entities should expose both current status and recency.

Recommended status vocabulary:

- healthy
- pending
- running
- stale
- failed
- retrying
- disabled
- needs review
- conflicted

Status should be consistent across orders, products, inventory, integrations, jobs, and automations.

### An unrecognised backend value (#2678)

A closed union on the frontend is a **claim about the wire, not a guarantee about
it** — most list payloads are not schema-parsed, so a rolling deploy, a stale
cached bundle, or a replayed cached response can all deliver a value this build
does not know. Three rules:

1. **Never render an unrecognised value as a known one.** Coalescing it into a
   real member (`?? 'not-shipped'`) states something false about the operator's
   own data. A quiet lie is worse than the loud failure it replaces.
2. **Never drop it silently.** Rendering nothing reads as a row that has no such
   fact, which is a different claim again.
3. **Surface it, neutrally.** A `neutral` `StatusBadge` reading `Unknown ({raw})`
   — never a status tone, which would assert whether the state is good or bad.
   Truncate the raw value so one row cannot break the ~17-character pill budget,
   and where the value is blank render bare `Unknown`: `Unknown ()` claims to
   quote the offending value and quotes nothing.

Absence is a separate question and keeps whatever contract the backend documents
(on the orders list, an absent `fulfillmentState` genuinely means `not-shipped`).
Distinguish the two — a guard that conflates them reintroduces rule 1.

### Order-row signal placement (#2081)

The orders list carries several signals per row. They are organised into **three semantic groups**
(consolidated in #1713), each with one primary badge and subordinate detail beneath it:

| Group | Primary | Subordinate |
|---|---|---|
| **Status** | order health | **lifecycle phase** (#2310, ADR-059); **OMS inert state** (#2356); failure reason; **exceptions** (e.g. an open return) |
| **Shipment** | fulfillment state | packed, ship-by SLA + countdown, delivery owner, carrier |
| **Money** | total | payment, invoice clearance, created |

Four rules govern anything added to a row:

1. **Shipment reads as time.** Its stack is ordered by when things happen — *packed → shipped → due
   → carrier* — so the column scans as a sequence rather than a list of unrelated facts. A new
   shipment-related signal is inserted at its chronological position, not appended.
2. **A workflow position is a tick; an exception is a badge.** Packed is binary and renders as a
   tick, because the row already carries several distinct badge vocabularies and another pill
   makes them compete. Exceptions (returns) are badges, and they belong in the **Status** group where
   failure reasons already live.

   **The ADR-059 lifecycle phase is the standing exception, and it is a badge (#2310).** The rule
   above is about *crowding*: a signal that adds no new axis should not spend a pill. The phase does
   add one — it is a deliberate **second orthogonal partition** beside health, not a refinement of
   it (a held order is usually also `synced`), and it is a **vocabulary of nine values, not a
   workflow tick**, so a tick cannot express it and a subordinate line would bury the one word that
   says where the order actually is. Approved as such at the #2310 gate. The exception is
   therefore closed to further growth: each further vocabulary needs its own decision, not this
   paragraph.

   **The reservation shortfall is one such vocabulary, and it is a badge in the Status group
   (#2350).** This is the "own decision" the sentence above demands, taken at the #2628 gate rather
   than assumed by the paragraph. Three things settle it. It is an **exception**, not a workflow
   position, so the tick form cannot carry it. It is an exception about *this order's own line* —
   "we promised more of this sku than the master now has, and this order is the one at risk" —
   which is exactly what the Status group means, so it goes there beside the failure reasons. And
   it sits **beside order health, never inside it**: `OrderHealthValues` is a partition whose values
   must sum to the KPI cards, so adding a shortfall value would either double-count or hide a sync
   failure behind a stock one — the same reason #2100 declined a sixth `OrderHealth` bucket and
   shipped a non-partitioning field instead.

   Two placements were rejected. The **Money group** is about amounts, and a shortfall is about
   units the buyer may not receive; putting it there would make a currency column mean two things.
   A **new column** would cost every row permanent width for a state the overwhelming majority of
   rows never have — the same objection that keeps returns in the Status group.

   Tonally it is `warning`, never `error`: the order is at risk, not broken, and reserving red for
   real failures is what keeps a red row meaning outstanding work. The exception remains closed:
   each further vocabulary needs its own decision, not this paragraph.

   The mitigation that keeps the pills from competing is **tonal**, and it is load-bearing rather
   than incidental: the dominant `ready` phase renders **neutral**, as do `cancelled` and every
   other non-exceptional value, so on an ordinary row exactly one badge carries colour and the
   phase reads as a label beside it. A phase that ever renders a warning/error tone alongside a
   non-`healthy` health badge is the shape this rule was written to prevent.

   **The OMS inert-state badge is a further vocabulary, and it is taken here as its own decision
   (#2356).** The paragraph above closed the exception to further growth and required a decision
   rather than an inheritance; this is that decision. It qualifies on the same ground the phase did
   — it adds an **axis**, it is not a refinement of one. Health answers *did something fail*, the
   phase *what stage is this at*, fulfillment *where is the parcel*; an inert state answers
   **what OpenLinker stopped deciding**, which is orthogonal to all three (an order OpenLinker
   refused to route is routinely `synced` and `ready`). It is also a *vocabulary*, not a tick: four
   values (`Stopped` / `At risk` / `Blocked` / `Not matched`, spec § 4.2), each pointing at a
   different remedy, so a binary affordance cannot carry it.

   **It does NOT inherit the phase's tonal mitigation, and that difference is the point.** An
   attention badge is **never neutral** — it exists to say something is wrong — so a row carrying
   one deliberately shows two coloured pills. That is not the crowding the rule guards against; it
   is the signal. The cost is bounded by how rare the state is: the badge renders only where a
   producer wrote one, and a healthy install shows none at all. **The exception is closed again**:
   each further vocabulary needs its own decision, not this paragraph.
3. **The list displays; the detail page acts.** Every row affordance is a link (`Generate label`,
   `Issue invoice`), never an in-place mutation. Introducing in-place editing to this table is a new
   interaction pattern and needs its own decision — it is not a styling choice.
4. **Never extend the health vocabulary.** `OrderHealthValues` is a partition whose five values must
   stay exhaustive and mutually exclusive so the KPI cards sum to the total. New signals sit *beside*
   health, never inside it. And no signal may be frontend-only: `deriveOrderHealth` is a deliberate
   twin of SQL in `OrderRecordRepository`, so anything the backend cannot also compute can never
   become a server-side sort or filter. **The lifecycle phase does not bend this rule** — it sits
   strictly beside health rather than inside it (`OrderHealthValues` is untouched and its buckets
   still sum to the total), it is backend-derived with its own SQL twin in the same repository, and
   the two are held identical by `scripts/check-order-lifecycle-phase-mirror.mjs`. It is a
   server-side filter (`?phase=`) precisely because it satisfies rule 4, not in spite of it.

On narrow viewports the row becomes a card with a labelled fact list (`<dt>`/`<dd>`); a signal that
is a tick on desktop becomes a labelled fact there, and the Shipment block keeps its chronological
order.

**Keep a status pill inside ~17 characters.** BaseLinker's status model carries three name lengths and
reserves a 17-character "short name" explicitly for "space-limited areas like order tables". That is a
borrowed budget, not a derived one, but it is calibrated against a table rendering the same kind of
label at higher volume than ours.

**Why packed earns a place in the row here, when the market leader omits it.** BaseLinker's order list
has no packed column and no packed icon — packing state is visible only as whatever status an
automatic action moved the order into. That works because its statuses are **operator-defined folders
in a left sidebar with per-status counts**, so an operator simply creates a `Packed` folder and the
folder *is* the signal. OL deliberately did not build operator-defined stages (#1032), so it has no
substitute: without a row signal, packed state would be invisible while scanning. The omission
upstream is not evidence the signal is unwanted — it is evidence their information architecture
already carries it somewhere else.

**Not adopted, and why:** a draggable status board.

- **OL cannot honour the drop.** It could only apply for `ol_managed_carrier` orders — under the
  default `omp_fulfilled` routing the destination ships and OL merely observes, so the drop would
  either no-op or assert a status OL has no authority to write.
- **It is also the wrong gesture for the work.** The market leader has no board either, and its
  transitions are **bulk-select-and-act** (row checkboxes plus a toolbar action), **automated**
  (action chains), or **scanner-driven** — even status *reordering* uses arrow buttons, not drag.
  Drag-one-card-at-a-time is orthogonal to how order operators work at volume.

Counts-by-state belong in the summary cards above the list instead.

## Page Patterns

Standardize these patterns:

### List To Detail

Used for:

- orders
- products
- jobs
- automation rules

### Health To Drilldown

Used for:

- integrations
- sync status
- system health

### Setup Wizard

Used for:

- new integrations
- advanced onboarding

### Timeline And Audit

Used for:

- order history
- job execution
- sync events
- integration activity

### Mapping Editor

Used for:

- category mappings
- field mappings
- shipping mappings

### Two-Axis Bulk Editor (#1741 / #1830)

The bulk publish edit modal (`BulkEditModal`) is organized along two independent
axes rather than one flow per destination:

- **Variant shape** - a multi-variant product renders the two-pane layout (left
  rail of scopes: Shared base + one per variant, right pane = the active scope's
  form, inherit/override provenance badges); a simple/single-variant product
  collapses to a flat form with no rail.
- **Destination kind** - a marketplace destination (`OfferCreator`) shows the
  offer field set (category tree + parameter schema, EAN self-link); a shop
  destination (`ProductPublisher`, #1830) shows the shop field set (category in
  the top crumb bar, structured attributes, content, visibility, price/stock).

Both axes reuse the same shell chrome (rail, accordion heads, provenance badges,
discard-guard dialog) - only the field set inside a scope changes with the
destination kind. A destination's sub-capabilities (`ShopCategoryBrowser`,
`ShopAttributeReader`, `CategoryBrowser`, …) gate which sections render; never
branch on `platformType`.

## Accessibility

The operations cockpit must remain accessible even when dense.

Required:

- keyboard navigable shell and filters
- visible focus states
- sufficient contrast
- badges that do not rely only on color
- field-level error association
- accessible tables and status labels

## Do Not

- do not center the app on decorative dashboards
- do not use glassmorphism as the primary shell style
- do not create unique page layouts for every module
- do not hide failures and retry behavior
- do not make settings the center of the product
- do not optimize for empty whitespace over operational readability

## FE-002 refactor epic

Tracked by epic [#236](https://github.com/openlinker-project/openlinker/issues/236) with six phase sub-issues (tokens → shell → primitives → detail pages → forms → dashboard). Every phase PR should attach before/after screenshots and reason about the change against this style guide.

---

This style guide complements `docs/frontend-architecture.md`, which remains the source of truth for technical architecture and state boundaries.
