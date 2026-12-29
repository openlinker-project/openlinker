/**
 * CommandPalette
 *
 * Data-agnostic ⌘K command palette primitive built on `cmdk`. Renders a
 * Radix Dialog overlay containing a cmdk Command root. Consumers supply
 * `groups` of `PaletteItem`s; the component handles rendering, keyboard
 * navigation, and empty/loading states.
 *
 * Only this file may import from `cmdk`. All other layers must import the
 * project primitive instead (#333).
 *
 * @module shared/ui
 */
import { Command } from 'cmdk';
import { forwardRef, type ComponentPropsWithoutRef, type ReactElement } from 'react';
import { Dialog, DialogContent, DialogTitle } from '../dialog/dialog';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

export interface PaletteItem {
  id: string;
  label: string;
  description?: string;
  onSelect: () => void;
}

export interface PaletteGroup {
  key: string;
  heading: string;
  items: PaletteItem[];
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  groups: PaletteGroup[];
  loading?: boolean;
  placeholder?: string;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'commandPalette'>>;
}

export function CommandPalette({
  open,
  onOpenChange,
  query,
  onQueryChange,
  groups,
  loading = false,
  placeholder,
  labels,
}: CommandPaletteProps): ReactElement {
  const copy = useUiLabels('commandPalette', labels);
  const hasItems = groups.some((g) => g.items.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="command-palette"
        // The palette has no prose to describe it; `undefined` tells Radix the
        // omission is deliberate (it warns on a dialog with no description).
        aria-describedby={undefined}
        // cmdk's Command provides its own focus management — suppress the
        // Radix default auto-focus so the input receives focus instead.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {/* Radix names the dialog from its Title; visually the input says it all. */}
        <DialogTitle className="sr-only">{copy.label}</DialogTitle>
        <Command className="command-palette__command" shouldFilter={false} loop>
          <div className="command-palette__input-row">
            <span className="command-palette__search-icon" aria-hidden="true">
              ⌕
            </span>
            <Command.Input
              className="command-palette__input"
              placeholder={placeholder ?? copy.placeholder}
              value={query}
              onValueChange={onQueryChange}
              autoFocus
            />
          </div>

          <Command.List className="command-palette__list" aria-label={copy.results}>
            {loading ? (
              <Command.Loading>
                <div className="command-palette__state">{copy.searching}</div>
              </Command.Loading>
            ) : !hasItems ? (
              <Command.Empty>
                <div className="command-palette__state">
                  {query.length > 0 ? copy.noResults : copy.startTyping}
                </div>
              </Command.Empty>
            ) : (
              groups.map((group) =>
                group.items.length > 0 ? (
                  <Command.Group
                    key={group.key}
                    heading={group.heading}
                    className="command-palette__group"
                  >
                    {group.items.map((item) => (
                      <Command.Item
                        key={item.id}
                        value={item.id}
                        className="command-palette__item"
                        onSelect={item.onSelect}
                      >
                        <span className="command-palette__item-label">{item.label}</span>
                        {item.description ? (
                          <span className="command-palette__item-description">
                            {item.description}
                          </span>
                        ) : null}
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null,
              )
            )}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

// CommandPaletteTrigger — thin button that activates the palette.
// Wraps a forwardRef so parent can focus it programmatically.

type CommandPaletteTriggerProps = ComponentPropsWithoutRef<'button'> & {
  onClick: () => void;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'commandPalette'>>;
};

export const CommandPaletteTrigger = forwardRef<HTMLButtonElement, CommandPaletteTriggerProps>(
  function CommandPaletteTrigger({ onClick, className = '', labels, ...props }, ref) {
    const copy = useUiLabels('commandPalette', labels);
    const classes = ['shell-topbar__search', className].filter(Boolean).join(' ');
    return (
      <button
        ref={ref}
        type="button"
        className={classes}
        onClick={onClick}
        aria-label={copy.open}
        title={copy.open}
        {...props}
      >
        <span className="shell-topbar__search-icon" aria-hidden="true">
          ⌕
        </span>
        <span className="shell-topbar__search-placeholder">
          {copy.trigger}
        </span>
        <kbd className="shell-topbar__search-kbd" aria-hidden="true">
          ⌘K
        </kbd>
      </button>
    );
  },
);
