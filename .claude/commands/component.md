---
description: "Scaffold a new shared UI component in @openlinker/ui following all project patterns"
argument-hint: "<ComponentName>"
allowed-tools: Read, Write, Edit, Grep, Glob, Bash
---

# Create a New Shared UI Component

Create a new shared UI component named `$ARGUMENTS` in the design-system package `libs/ui` (`@openlinker/ui`).

A shared component is one more than one page uses and that needs nothing app-specific (no session, API client, app router, feature module). If it needs any of those, it is not shared: build it in the feature or in `apps/web/src/shared/ui/` next to `AccessGate` and the other app-only components.

## Before You Start

1. Read `libs/ui/DESIGN.md` (layers, who owns a selector, known gaps)
2. Read `libs/ui/src/styles/tokens.css` for the design tokens
3. Read `docs/frontend-ui-style-guide.md` for visual and interaction standards
4. Check `libs/ui/src/index.ts` and Storybook (`pnpm --filter @openlinker/ui storybook`, port 6006): reuse or extend before creating new
5. Read `.claude/rules/ui-components.md` for all component conventions

## One folder per component

`libs/ui/src/components/{kebab-name}/`:

| File | What |
|---|---|
| `{kebab-name}.tsx` | the component |
| `{kebab-name}.css` | its styles, and only its styles |
| `{kebab-name}.stories.tsx` | every state and variant, for the design book |
| `.design-sync/previews/{PascalName}.tsx` | the claude.ai preview: the same states as the stories, as named exports that import from `@openlinker/ui` (copy the shape of `.design-sync/previews/Chip.tsx`). Name the file after the exported component, because the sync matches previews to exports by name. Each export must be a function, not a JSX element, or the harness finds nothing to mount. A component that portals to `<body>` (dialog, popover, panel) also needs a `cardMode: "single"` override with a viewport in `.design-sync/config.json`, or it renders outside its card. Without a preview the component reaches claude.ai as a grey card |
| `{kebab-name}.test.tsx` | behaviour tests |

## Component: `{kebab-name}.tsx`

```tsx
/**
 * {ComponentName}
 *
 * {One paragraph: what it is for and when to use it instead of a neighbour.}
 *
 * @module components
 */
import { forwardRef, type ComponentPropsWithoutRef } from 'react';

import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

export interface {ComponentName}Props extends ComponentPropsWithoutRef<'{native-element}'> {
  // Custom props (use `tone`, `invalid`, `compact` naming)
  /** Per-instance override of the component's own labels. */
  labels?: Partial<UiLabelGroup<'{labelGroup}'>>;
}

export const {ComponentName} = forwardRef<HTML{Element}Element, {ComponentName}Props>(
  function {ComponentName}({ className = '', labels, ...props }, ref) {
    const copy = useUiLabels('{labelGroup}', labels);
    const classes = ['{block}', className].filter(Boolean).join(' ');
    return <{element} ref={ref} className={classes} aria-label={copy.close} {...props} />;
  },
);
```

Rules:

- `forwardRef` with a named function; extend native props; merge `className`; spread `...props`.
- **Text:** content is `children` or a prop. Text that belongs to the component's mechanics ("Close", "Next", "No results") comes from `useUiLabels`. Never import the app's i18n, never hardcode English in JSX (the lint rule covers `libs/ui`).
- **Imports:** only inside `libs/ui` (relative paths) and its declared dependencies. Importing from `apps/web` fails ESLint.
- No clsx, no CVA, no styled UI library. Headless libraries (Radix, TanStack) only wrapped by the component.

## Labels (only if the component has mechanics text)

1. Add the group to `libs/ui/src/labels/default-ui-labels.ts` (English).
2. Add the **same** group and keys to `apps/web/src/locales/en/ui.json` and the Polish text to `apps/web/src/locales/pl/ui.json`.
3. `default-ui-labels.test.ts` fails if 1 and 2 differ.

## CSS: `{kebab-name}.css`

```css
/* {ComponentName}: one line on what the block is. */
.{block} {
  color: var(--text-primary);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-control);
  padding: var(--space-2) var(--space-3);
}
.{block}--{modifier} { }
.{block}__{child} { }
```

Then wire it up:

1. Add `@import '../components/{kebab-name}/{kebab-name}.css' layer(ol.components);` to `libs/ui/src/styles/index.css`.
2. Add every BEM block the component owns to `libs/ui/src/styles/block-owners.json` (`"{block}": "{kebab-name}"`).

Rules:

- BEM names, all values from tokens (radius roles, spacing scale, colour tokens). `check-css-radius` and `check-design-tokens` run in `pnpm lint`.
- Only the component's own classes. A page that restyles the component writes that rule in the app (`apps/web/src/styles/app/*.css`, layer `app`) in its page context: `.orders-page .{block}`. The app layer always wins, so no specificity games.
- Focus: `outline: 2px solid var(--accent-focus); outline-offset: 2px;`. Disabled: `opacity: 0.55; cursor: not-allowed;`.

## Export

Add the component (and its props type) to `libs/ui/src/index.ts` in the right catalog group. If app code imports it through `apps/web/src/shared/ui/index.ts`, that file already re-exports the package.

## Stories: `{kebab-name}.stories.tsx`

```tsx
/**
 * {ComponentName} stories: {what the stories show}.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';

import { {ComponentName} } from '../../index';

const meta: Meta = { title: 'Components/{ComponentName}', component: {ComponentName}, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <{ComponentName}>Orders</{ComponentName}> };
```

- One story per state the component really produces (tones, sizes, disabled, error, loading, empty). Read the CSS first: do not invent a variant no rule paints.
- Real OpenLinker copy (orders, offers, connections, SKUs, PLN amounts). The router, tooltip provider and English labels come from `.storybook/preview.tsx`.
- Popovers, menus and dialogs render open where the component allows it, so the docs page shows them.
- Use `const meta: Meta` and `type Story = StoryObj` (a `satisfies` meta breaks declaration emit).

## Test: `{kebab-name}.test.tsx`

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { {ComponentName} } from './{kebab-name}';

describe('{ComponentName}', () => {
  it('should render its content when given children', () => {
    render(<{ComponentName}>Orders</{ComponentName}>);
    expect(screen.getByText('Orders')).toBeInTheDocument();
  });

  it('should forward the ref to the native element', () => {
    const ref = { current: null as HTML{Element}Element | null };
    render(<{ComponentName} ref={ref}>Orders</{ComponentName}>);
    expect(ref.current).toBeInstanceOf(HTML{Element}Element);
  });

  it('should keep its own class when given a className', () => {
    render(<{ComponentName} className="custom">Orders</{ComponentName}>);
    expect(screen.getByText('Orders')).toHaveClass('{block}', 'custom');
  });
});
```

## Accessibility Checklist

- [ ] Semantic HTML element (not a `<div>` with a role)
- [ ] Keyboard accessible (Tab, Enter, Escape where appropriate)
- [ ] Visible focus outline
- [ ] `aria-invalid` supported if it is a form control
- [ ] Decorative elements have `aria-hidden="true"`
- [ ] Colour is never the only signal
- [ ] The Storybook a11y panel shows no violations for any story

## Quality Gate

```bash
pnpm --filter @openlinker/ui type-check
pnpm --filter @openlinker/ui lint
pnpm --filter @openlinker/ui test -- {kebab-name}
pnpm check:invariants            # layers guard, i18n rule, tokens, radius
```

Then open the stories in Storybook and look at every one.

## After merge: claude.ai

The claude.ai design system ("OpenLinker UI", link in `.design-sync/artifact.json`) is built from this package. A new or changed component reaches it only through `/design-sync`, which the **user** runs. Check that `.design-sync/previews/{PascalName}.tsx` exists and shows the same states as the stories; a preview that throws or needs a provider the config does not give is the most common reason a card comes out blank (see `.design-sync/NOTES.md`). Remind them in the PR description and in your final message; do not try to run it yourself.
