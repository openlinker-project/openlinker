# @openlinker/ui: how the styles are put together

This package is OpenLinker's design system: the tokens, the base styles and the
shared React components the admin app is built from. This file is about the CSS.
For text and translations, see `src/labels/ui-labels.tsx`.

## Using it

```css
/* first statement of the host's entry stylesheet */
@layer ol.tokens, ol.base, ol.components, app;
@import '@openlinker/ui/styles.css';
@import './my-page.css' layer(app);
```

`@openlinker/ui/tokens.css` is available on its own when a host wants the design
tokens without the components.

## On claude.ai

The design-system owner is @piotrswierzy (see `.github/CODEOWNERS`).
The package is published to a claude.ai Design System artifact, "OpenLinker UI"; its link is in
`.design-sync/artifact.json`. That artifact is a copy. Its README opens with the commit it was
built from (`.design-sync/build-readme.mjs`).

- **Making it visible.** A new artifact is private to the person who synced it. Its owner opens it
  and uses **Share** to give the organization, or a group, access. An admin must also allow
  **Design systems** in Organization settings > Artifacts. It is on by default on Team plans and
  off by default on Enterprise. Once shared, it appears
  in the design system menu when anyone in the organization makes a design or a slide deck.
- **Using it.** Pick "OpenLinker UI" in the design system menu, or paste the link into a chat.
  You can use it there, but you cannot change its components there.
- **Updating it.** Change the code here, merge it, then run `/design-sync` in Claude Code. It
  sends only what changed, to the same link. A person runs it. An agent never runs it, it only reminds you.
  Running it needs the owner or the Editor role on the artifact.
- **The artifact page is read-only after a sync.** A change belongs here, in a pull
  request.

## Changes from outside engineering

People outside engineering (marketing, design) may propose component changes with Claude Code.
The repo already gives them the steps: `/create-issue`, then `/work`, which build the change in
this package with stories and a claude.ai preview. Five rules keep that safe:

1. **Draft pull requests only.** An engineer marks it ready after reading it.
2. **Review by a code owner.** `.github/CODEOWNERS` requests review on `libs/ui/` and `.design-sync/` from the
   design-system owner. An agent never merges. Today the repo allows a maintainer to merge their
   own pull request and does not require code-owner review (`GOVERNANCE.md`), so this rule is
   followed by people, not enforced by GitHub.
3. **The checks must pass.** CI skips its heavy jobs while a pull request is a draft. They run
   once an engineer marks it ready: lint (which includes `pnpm check:invariants`: layers,
   tokens, i18n), type-check and the tests. A red check is not waived for a small change.
4. **Show it.** The pull request links the stories it changed (Storybook, the component
   catalogue: `pnpm --filter @openlinker/ui storybook`) and states what an operator will see
   differently.
5. **Sync after merge, not before.** Run `/design-sync` from an up-to-date `main`, so the
   artifact never shows unmerged work. The stamp names the branch and marks anything else
   "(not main)". It also flags uncommitted changes. So a sync from anywhere else shows. The sync
   does not run in CI yet, so after a merge that touches `libs/ui`, the owner compares the
   commit in the artifact's stamp with `git rev-parse --short=12 origin/main` and re-runs it
   when they differ.

## The layers

| Layer | What is in it | Notes |
|---|---|---|
| `ol.tokens` | CSS custom properties: colour, type, spacing, radius | `src/styles/tokens.css` |
| `ol.base` | reset, body, links, `button` element defaults | `src/styles/base.css`, `src/styles/base-elements.css` |
| `ol.components` | one stylesheet per component, plus shared utilities | `src/components/<name>/<name>.css`, `src/styles/utilities.css`, `src/styles/vendor/` |
| `app` | everything the host app writes | declared by the host |

A later layer wins over an earlier one whatever the selector specificity. So the
host overrides a component in its page context without a specificity race:

```css
@layer app {
  .orders-page .button { min-height: 36px; }
}
```

Rules:

- Declare the layer order **first**, before any import. A layer is ranked by
  where it first appears, so an import that comes before the declaration can
  silently put `app` at the bottom.
- CSS a component imports itself (lazy feature CSS) wraps itself in
  `@layer app { ... }`. An unlayered rule beats every layer.
- `!important` inverts layer order (a package `!important` beats an app one).
  Avoid it in the package.
- Third-party CSS that injects itself unlayered is switched off and shipped here
  inside a layer instead. Tiptap: `injectCSS: false` in the rich-text editor, the
  same CSS in `src/styles/vendor/prosemirror.css`. Re-copy it on a tiptap upgrade.

## Who owns a selector

`src/styles/block-owners.json` maps each BEM block to the component that owns it
(`"pagination": "list-pagination"`). A rule belongs to a component when every
class in it is one of that component's blocks (`is-*` / `has-*` state classes
do not count). A rule that mixes a component with page classes is a page
override and stays in the app.

When you add a component, add its blocks to the file. When you write an app rule
that only targets a component's own classes, `scripts/check-component-css-layers.mjs`
fails and asks you to move it into the component's stylesheet.

## Known gaps

These are deliberate, so the move changed no pixel. Each one is a design decision
to take separately.

- **Input, select and textarea defaults, and the `.control` primitive, are still
  app CSS.** Today `input[type="text"]` and friends outrank app utility classes
  such as `.mono` by specificity, so about 55 inputs that carry `.mono` render in
  the sans face, and the fulfillment filter's `width: 20rem` never applies. In a
  layer under the components they would start applying. Moving them is a visible
  change: decide the mono inputs first, then move these rules to `ol.base` and the
  `.control` rules to the input component.
- **Two declarations were removed because they never applied:**
  `.cost-worklist__num { text-align: right }` (the data-table cell rule always won)
  and the segmented control's disabled `opacity: 0.5` (`button:disabled` always
  won with 0.55). Right-aligned cost columns are probably what was meant.

## How the move was proven

Computed styles (about 80 properties per element) were captured for every page at
three viewports on frozen data, before and after, with
`ol-css-baseline/tools/capture.mjs` and compared with `compare-styles.mjs`.
300 of 303 page captures and all 30 OMS captures (10 routes, 3 viewports) are identical; the remaining three differ
the same way when the old build is re-captured (data drift).
