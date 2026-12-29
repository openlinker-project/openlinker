# design-sync notes, OpenLinker UI

Repo-specific gotchas for future syncs. Read this before re-running.
Target: the **Design System artifact "OpenLinker UI"** (`.design-sync/artifact.json`), first
synced 2026-12-03. The old claude.ai/design project (`projectId`, still in config.json but
unused) is not reachable any more and was not moved; this artifact replaces it.
Re-created 2026-12-07 in the BlockyDevs organization: the first artifact (GxgNBhnaLP4gsJ9pCwp1UX)
lived in a personal organization and answers "not found" from any other account. An artifact
belongs to the organization it was made in, so sync from an account in the team's organization.

## Setup this repo needs (not the converter's defaults)

- **Node 22 is mandatory.** The system default here is Node 25, whose built-in
  `localStorage` shadows happy-dom and breaks `apps/web` tests. Always
  `export PATH="$HOME/.nvm/versions/node/v22.22.1/bin:$PATH"` first.
- **The source is the `@openlinker/ui` package (#4436), not `apps/web`.** Since #4436 the
  shared components live in `libs/ui`, and `config.json` points there: `pkg` is
  `@openlinker/ui`, `srcDir` is `src/components`, and the entry is the package barrel
  `libs/ui/src/index.ts` (the curated #611 catalog moved with it). The package has a real
  build, so the old hand-generated `.d.ts` step is gone:

  ```sh
  pnpm --filter @openlinker/ui build   # emits libs/ui/dist with .d.ts
  ```

  The converter reads the types entry from `publishConfig.types` (it ignores
  `publishConfig.exports`), so `libs/ui/package.json` carries `publishConfig.types` and
  `publishConfig.main`. Without them: `[ZERO_MATCH]`, 0 components.
- **`cssEntry` is `dist/design-sync.css`, written by `.design-sync/build-css.mjs`** (part of
  `buildCmd`). The converter copies `cssEntry` verbatim and does not follow `@import`s that
  leave the package, so `.storybook/preview.css` (one import of the app stylesheet) shipped
  0 KB of styles. The script inlines the same stylesheet (layers kept) and drops `@font-face`
  (app-root `/fonts/` urls; `fonts.css` ships them). The package stylesheet alone is not
  enough yet: input/select/textarea defaults still live in the app (see `libs/ui/DESIGN.md`).
- **The README header is stamped, written by `.design-sync/build-readme.mjs`** (last step of
  `buildCmd`). It prepends the commit, branch and build date, plus a "published copy, do not edit
  here" line, to `conventions.md` and writes `libs/ui/dist/design-sync-readme.md`, which
  `readmeHeader` points at. Edit `conventions.md`, never the generated file. A sync from an
  uncommitted tree says so in the stamp.
- **Most previews are ported from the stories.** 61 were generated from
  `libs/ui/src/components/*/*.stories.tsx` by a one-off converter (CSF `render` -> named
  export, `../../index` -> `@openlinker/ui`); the file header says so. When a story changes,
  update the preview too. 24 were authored earlier for claude.ai/design, the rest by hand.
- **Fonts need a CSS entry, not bare `.woff2` paths.** Listing the 14 woff2 files in
  `extraFonts` copied them but emitted no `@font-face`, so `[FONT_DANGLING]` persisted
  and every design would have rendered in fallback while looking fine. Fix:
  `.design-sync/fonts.css` (committed) holds the real rules with urls repointed at
  `../apps/web/public/fonts/…`, and `extraFonts` points at that one file.
- **`cfg.provider` is `MemoryRouter` > `TooltipProvider`.** Without `TooltipProvider`,
  `Tooltip` and `SettingsIndexRow` throw. **`MemoryRouter` because:** Six catalog components use react-router
  (`back-link`, `data-table`, `entity-label`, `kpi-card`, `metric-card`, `settings-index-row`);
  without it they render blank with
  `useNavigate() may be used only in the context of a <Router>`.
  `react-router-dom` is in `extraEntries` so the name exists on the bundle global.

## Preview authoring, house rules learned the hard way

- **Every export must be a component FUNCTION**, never a JSX element. The harness
  collects `typeof === 'function'` + uppercase name, then mounts via `createElement`.
  `export const X = (<div/>)` yields "preview module evaluated to no exports".
- **Check `index.css` before sweeping a prop.** `.status-badge--solid` paints one dark
  chip and has ZERO tone-specific rules, so a `solid × tones` sweep rendered three
  identical chips and implied tone mattered. Cards are imitated by the design agent, so
  a misleading card teaches the wrong API. Batch D correctly verified
  `.kpi-card--{success,warning,error}` and `.metric-card--{…,info}` before sweeping.
- **Curate from `/dev/ui`** (`apps/web/src/pages/dev-ui/sections/{brandbook,primitives,patterns}-section.tsx`)
 , the repo's own live design system, with real operator copy and real fixtures. It is
  also the visual regression reference for any CSS change.
- Emitted `.d.ts` files **under-report** inherited native props (Input/Textarea/Select)
  and do not expand referenced interfaces (`KeyValueList.items` is typed
  `KeyValueItem[]` with the member shape unexported). Verify against
  `libs/ui/src/components/<name>/<name>.tsx`. This was a consequence of the missing library
  build (#2299); recheck once the package build (#4436) emits real `.d.ts` files.
- `Combobox` takes `ariaLabel`, not `aria-label`. Avoid `React.CSSProperties`
  annotations in previews. Use `defaultValue`, not `value`, for uncontrolled inputs.
- `Textarea rows={6}` is not honoured in the harness (content clips).

## Component-specific facts

- `EmptyState`, `ErrorState` and `LoadingState` all live in ONE file,
  `libs/ui/src/components/feedback-state/feedback-state.tsx`, a name-based file search misses them.
  They are also **not prop-symmetric**: `ErrorState` has no `liveRegion` (hard-codes
  `role="alert"`), and `ErrorState`/`LoadingState` default their `eyebrow`, so the real
  axis is overriding it.
- `Alert.children` is **required**; `title` is the optional half. A title-only story is
  not a legal use.
- `BulkActionBar` renders invisibly at `count === 0`, `.bulk-action-bar--hidden`
  (`opacity: 0` + `aria-hidden`). Its blank card was correct behaviour, NOT a config
  bug. Pass a real selection.
- `StructuredErrorList` returns `null` on an empty array, so no empty story exists. Its
  only axis is `translate`.
- `CheckboxCell` is ~14px tall; its card viewport is pinned to `320x120`. A first pass
  with 4 labelled rows was **silently clipped** with no warning on the sheet. A fifth
  state would need ~160px.

## Known render warns (triaged, a warn NOT listed here is new)

- `[RENDER_THIN]` on the 9 `*Icon`s, `SettingsGlyph`, `DocumentKindGlyph`, `Sparkline`,
  `QrCode`, `WarningPopoverTooltip`: small text-less SVGs, correct.
- `[TOKENS_MISSING]` for `--a`, `--b`, `--x`, `--ripple-x`, `--spring-pop*`, `--accent`,
  `--bg-subtle`: local custom properties the app CSS sets inline or per element, not tokens.
- `[THEME_SKIPPED]` for `html[data-font-size=…]`: the font-size scale, not a theme.
- 32 floor cards are sub-parts that only render inside a parent with its own preview
  (`Dialog*`, `DropdownMenu*`, `Popover*`, `Tabs*`, `Tooltip*`, `StatusCardBadge`,
  `FilterChecks`, `KpiGrid`, `SortStack`, `StaticSortLabel`, `SettingsIndexList`,
  `QuickFiltersLabel`…) plus `UiLabelsProvider`/`MotionProvider`. Deliberate.

## Capture quirks (package-capture.mjs)

- **The capture freezes the page clock** (`page.clock.setFixedTime`), so Motion entrance
  animations never leave their first frame (opacity 0). Previews of anchored popovers
  (`MotionPopover`, `PopoverOnHover`, `IconWithOnHoverPopoverTooltip`) open the real
  panel on mount and set it to the animation's end state from a MutationObserver.
  `OptionList` takes `entrance={false}` instead. `Infotip` (no motion) just clicks.
- Even so, `package-capture.mjs`'s per-cell shot of those three popovers comes out closed,
  while a fresh page with the same server, viewport and frozen clock shows them open. They
  were graded from such probe screenshots (see the grade notes). Re-check on the next sync.
- Overlay cards (`Dialog`, `ConfirmDialog`, `CommandPalette`, `Tooltip`, `DropdownMenu`,
  `Popover`, `FilterSheet`, `SidePanel`, the three popovers) need `cardMode: single` +
  viewport: they portal to `<body>`, outside the grid cell.
- `CommandPaletteTrigger` uses `.shell-topbar__search`, `display:none` below 1024px; the
  preview forces `display:inline-flex`.
- `TimeDisplay format="relative"` uses the host's `relativeTime` formatter; the package
  default prints an absolute date, so the preview supplies one via `UiLabelsProvider` with
  a pinned "now".

## Previously blocked, now authored

- **`Dialog` and `Tooltip` previews are live again.** They were parked because the old
  `shared/ui` barrel exported only the bare Radix roots. The `@openlinker/ui` barrel exports
  every sub-part (`DialogContent`, `TooltipContent`, ...), so the parked previews were
  renamed back to `.tsx` and import from `@openlinker/ui`. Check their cards on the next sync.

## Repo defects found during syncs (not fixed here)

- **`PopoverOnHover` clips its own text** (and so `IconWithOnHoverPopoverTooltip`):
  `.motion-popover.popover-on-hover { padding: 0; overflow: hidden }` plus
  `.popover-on-hover__body { margin: -6px }` makes the panel 12px shorter and narrower than
  its text. Same rules and order on the base branch, so it predates #4436. Visible in
  Storybook too.
- **`OptionList` rows without an `icon` squash the label** into the 22px icon column
  (`grid-template-columns: 22px minmax(0,1fr) auto` is unconditional). The preview gives the
  carrier rows an icon.

- **`<Input invalid />` never paints the red border.** `.control--invalid` (specificity
  0,1,0, `index.css:834`) loses to the base `input[type='text'], …` block (0,1,1,
  `index.css:718`) which sets `border: 1px solid var(--border-default)`. It only looks
  right in-app because `FormField` injects `aria-invalid`, matching the 0,1,1
  `input[aria-invalid='true']` selector in the same group. `Textarea`/`Select` are
  unaffected (bare-element base selectors). Fix would be `input.control--invalid`.
  The preview passes both `invalid` and `aria-invalid` to mirror real rendering.

## Re-sync risks, what can silently go stale

- **`libs/ui/dist` is not committed.** A fresh clone must run `buildCmd`
  (see `buildCmd` in `config.json`) first, or the converter finds no types, no stylesheet
  and no README header.
- Minor copy: `EntityLabel`/`KeyValueList` previews show EUR amounts; PLN fits better.
- **`.design-sync/fonts.css` is a snapshot** of the `@font-face` rules scraped from
  `index.css`. If font families, weights or the `public/fonts/` filenames change, it
  goes stale silently, the build still succeeds and designs quietly fall back.
  Regenerate it from `ds-bundle/fonts/fonts.css`, repointing urls to
  `../apps/web/public/fonts/`.
- **Authored previews are pinned to today's component APIs.** A prop rename upstream
  makes a preview compile-fail, which silently drops that component to a floor card -
  check the build log for `! preview build failed: <Name>`.
- `TabsList` / `TabsTrigger` / `TabsContent` have standalone manifest entries with no
  previews (they are composed inside `Tabs`). They may deserve
  `componentSrcMap: {…: null}` exclusion on a future sync, deliberately left alone here
  rather than shrinking the published surface as a side effect.
- The catalog's non-component exports (`FORMAT`, `MASTER`, `Length`, `Id`,
  `DESCRIPTION`, `Density`, …) were NOT excluded; the converter classified them out on
  its own (45 components from 53 identifiers). If a future sync over-includes them, use
  `componentSrcMap: {"<Name>": null}`.
