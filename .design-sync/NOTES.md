# design-sync notes — OpenLinker → claude.ai/design

Repo-specific gotchas for future syncs. Read this before re-running.
Project: **OpenLinker UI** (`9811a593-63ff-4c9d-95bc-e80fe2651c8d`).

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

  **Not yet verified against the converter**: the first sync after #4436 must confirm the
  converter finds the types under `dist/` (it used to probe `types/`). If it reports
  `[ZERO_MATCH]`, check its types-root option before anything else.
- **`cssEntry` is `.storybook/preview.css`.** It imports the app's full stylesheet, the same
  CSS the Storybook design book renders with. The package stylesheet alone is not enough
  yet: input/select/textarea defaults still live in the app (see `libs/ui/DESIGN.md`).
- **Stories are the design book; these previews feed claude.ai.** `libs/ui/src/components/*/*.stories.tsx`
  started as copies of these previews. When a component's API changes, update both, or
  replace this directory with the stories once the converter can read CSF.
- **Fonts need a CSS entry, not bare `.woff2` paths.** Listing the 14 woff2 files in
  `extraFonts` copied them but emitted no `@font-face`, so `[FONT_DANGLING]` persisted
  and every design would have rendered in fallback while looking fine. Fix:
  `.design-sync/fonts.css` (committed) holds the real rules with urls repointed at
  `../apps/web/public/fonts/…`, and `extraFonts` points at that one file.
- **`cfg.provider` must be `MemoryRouter`.** Six catalog components use router hooks
  (`back-link`, `data-table`, `entity-label`, `kpi-card`, `metric-card`, `theme-toggle`);
  without it they render blank with
  `useNavigate() may be used only in the context of a <Router>`.
  `react-router-dom` is in `extraEntries` so the name exists on the bundle global.

## Preview authoring — house rules learned the hard way

- **Every export must be a component FUNCTION**, never a JSX element. The harness
  collects `typeof === 'function'` + uppercase name, then mounts via `createElement`.
  `export const X = (<div/>)` yields "preview module evaluated to no exports".
- **Check `index.css` before sweeping a prop.** `.status-badge--solid` paints one dark
  chip and has ZERO tone-specific rules, so a `solid × tones` sweep rendered three
  identical chips and implied tone mattered. Cards are imitated by the design agent, so
  a misleading card teaches the wrong API. Batch D correctly verified
  `.kpi-card--{success,warning,error}` and `.metric-card--{…,info}` before sweeping.
- **Curate from `/dev/ui`** (`apps/web/src/pages/dev-ui/sections/{brandbook,primitives,patterns}-section.tsx`)
  — the repo's own live design system, with real operator copy and real fixtures. It is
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
  `libs/ui/src/components/feedback-state/feedback-state.tsx` — a name-based file search misses them.
  They are also **not prop-symmetric**: `ErrorState` has no `liveRegion` (hard-codes
  `role="alert"`), and `ErrorState`/`LoadingState` default their `eyebrow`, so the real
  axis is overriding it.
- `Alert.children` is **required**; `title` is the optional half. A title-only story is
  not a legal use.
- `BulkActionBar` renders invisibly at `count === 0` — `.bulk-action-bar--hidden`
  (`opacity: 0` + `aria-hidden`). Its blank card was correct behaviour, NOT a config
  bug. Pass a real selection.
- `StructuredErrorList` returns `null` on an empty array, so no empty story exists. Its
  only axis is `translate`.
- `CheckboxCell` is ~14px tall; its card viewport is pinned to `320x120`. A first pass
  with 4 labelled rows was **silently clipped** with no warning on the sheet. A fifth
  state would need ~160px.

## Known render warns (triaged — a warn NOT listed here is new)

- `[RENDER_THIN]` / floor cards on unauthored components are the deliberate baseline,
  not failures.

## Previously blocked, now authored

- **`Dialog` and `Tooltip` previews are live again.** They were parked because the old
  `shared/ui` barrel exported only the bare Radix roots. The `@openlinker/ui` barrel exports
  every sub-part (`DialogContent`, `TooltipContent`, ...), so the parked previews were
  renamed back to `.tsx` and import from `@openlinker/ui`. Check their cards on the next sync.

## Repo defect found during this sync (not fixed here)

- **`<Input invalid />` never paints the red border.** `.control--invalid` (specificity
  0,1,0, `index.css:834`) loses to the base `input[type='text'], …` block (0,1,1,
  `index.css:718`) which sets `border: 1px solid var(--border-default)`. It only looks
  right in-app because `FormField` injects `aria-invalid`, matching the 0,1,1
  `input[aria-invalid='true']` selector in the same group. `Textarea`/`Select` are
  unaffected (bare-element base selectors). Fix would be `input.control--invalid`.
  The preview passes both `invalid` and `aria-invalid` to mirror real rendering.

## Re-sync risks — what can silently go stale

- **`libs/ui/dist` is not committed.** A fresh clone must run
  `pnpm --filter @openlinker/ui build` first or the converter finds no types.
- **`.design-sync/fonts.css` is a snapshot** of the `@font-face` rules scraped from
  `index.css`. If font families, weights or the `public/fonts/` filenames change, it
  goes stale silently — the build still succeeds and designs quietly fall back.
  Regenerate it from `ds-bundle/fonts/fonts.css`, repointing urls to
  `../apps/web/public/fonts/`.
- **Authored previews are pinned to today's component APIs.** A prop rename upstream
  makes a preview compile-fail, which silently drops that component to a floor card —
  check the build log for `! preview build failed: <Name>`.
- `TabsList` / `TabsTrigger` / `TabsContent` have standalone manifest entries with no
  previews (they are composed inside `Tabs`). They may deserve
  `componentSrcMap: {…: null}` exclusion on a future sync — deliberately left alone here
  rather than shrinking the published surface as a side effect.
- The catalog's non-component exports (`FORMAT`, `MASTER`, `Length`, `Id`,
  `DESCRIPTION`, `Density`, …) were NOT excluded; the converter classified them out on
  its own (45 components from 53 identifiers). If a future sync over-includes them, use
  `componentSrcMap: {"<Name>": null}`.
