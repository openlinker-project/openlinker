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
