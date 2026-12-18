/**
 * SalesDocumentMenu (#4437)
 *
 * A small menu: one trigger, a list of actions with a hint each. Opening focuses the first item,
 * arrows move between items, Escape closes and returns focus to the trigger, a click outside closes.
 * Drawn inside the page (not portalled) so it keeps the screen's scoped styles, which is why it is
 * not the shared Radix dropdown.
 *
 * @module features/sales-documents/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

export interface SalesDocumentMenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  onClick: () => void;
}

export interface SalesDocumentMenuProps {
  trigger: ReactNode;
  /** Accessible name of the menu, and of the trigger when it carries only an icon. */
  label: string;
  items: readonly SalesDocumentMenuItem[];
  align?: 'start' | 'end';
  className?: string;
}

export function SalesDocumentMenu({
  trigger,
  label,
  items,
  align = 'end',
  className,
}: SalesDocumentMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const all = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const at = all.indexOf(document.activeElement as HTMLElement);
        all[(at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
        event.preventDefault();
      }
    };
    const onDown = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  return (
    <div className={['sd-menu', className].filter(Boolean).join(' ')} ref={box}>
      <button
        ref={button}
        type="button"
        className="sd-menu__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={typeof trigger === 'string' ? undefined : label}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>
      <div
        className={['sd-menu__pop', `sd-menu__pop--${align}`, open ? 'is-open' : ''].filter(Boolean).join(' ')}
        role="menu"
        aria-label={label}
        inert={!open}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={['sd-menu__item', item.danger ? 'is-danger' : ''].filter(Boolean).join(' ')}
            onClick={() => {
              setOpen(false);
              item.onClick();
            }}
          >
            <b>{item.label}</b>
            {item.hint ? <small>{item.hint}</small> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
