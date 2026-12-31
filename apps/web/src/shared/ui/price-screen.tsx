/**
 * Price screen parts (#3152)
 *
 * What the price queue, a channel's price rules and the purchase-cost list
 * share: the "more" menu, a dialog that rises from the bottom edge on a phone,
 * and an amount field with its unit inside. Composed from `@openlinker/ui`;
 * styles live in `76-price-screens.css`.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MoreIcon,
} from '@openlinker/ui';

/** Matches the breakpoint of `76-price-screens.css`. */
export const PRICE_SCREEN_PHONE = '(max-width: 767.98px)';

export interface MoreMenuItem {
  label: string;
  onSelect: () => void;
  'data-testid'?: string;
}

export function MoreMenu({
  label,
  items,
  disabled,
  'data-testid': testId,
}: {
  label: string;
  items: readonly MoreMenuItem[];
  disabled?: boolean;
  'data-testid'?: string;
}): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="prices-more" aria-label={label} disabled={disabled} data-testid={testId}>
          <MoreIcon size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem key={item.label} data-testid={item['data-testid']} onSelect={item.onSelect}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PriceSheet({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  'data-testid': testId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  footer: ReactNode;
  children?: ReactNode;
  'data-testid'?: string;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="prices-sheet"
        data-testid={testId}
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
        {children}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An input with its unit (`zł`, `%`) drawn inside the box; the input itself is the child. */
export function UnitField({
  unit,
  wide,
  children,
}: {
  unit: string;
  wide?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <span className="prices-unit" data-big={wide || undefined}>
      {children}
      <span aria-hidden="true">{unit}</span>
    </span>
  );
}
