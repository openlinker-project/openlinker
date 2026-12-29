/**
 * AutoAppliedDialog (#3151, ADR-072 decision 3)
 *
 * The last prices that went out without asking.
 *
 * Deliberately NOT paginated, filterable, or a dedicated page/route — the
 * entire scope of the "Daily digest" mode ADR-072 decision 3 cut. If a real
 * need for more surfaces later, that is new design work, not an extension
 * of this component.
 *
 * Not re-exported from the feature barrel — used only within
 * `features/price-changes` (`AutoAppliedNote`), per `§ Feature Public
 * Surface`: start narrow, widen later if a real external consumer appears.
 *
 * @module apps/web/src/features/price-changes/components
 */
import type { ReactElement } from 'react';
import { AbsentValue, Button, TimeDisplay } from '@openlinker/ui';
import { PriceSheet } from '../../../shared/ui/price-screen';
import { formatAmount } from '../../../shared/format/format-amount';
import type { PriceChangeAutoAppliedItem } from '../api/price-changes.types';
import { useMessages } from '../../../shared/i18n';

export interface AutoAppliedRow {
  item: PriceChangeAutoAppliedItem;
  /** `null` when the variant or its product could not be resolved (#3168 review). */
  productName: string | null;
  variantLabel: string | null;
  destinationLabel: string;
}

export interface AutoAppliedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly AutoAppliedRow[];
}

export function AutoAppliedDialog({ open, onOpenChange, rows }: AutoAppliedDialogProps): ReactElement {
  const copy = useMessages('price-changes').autoAppliedDialog;
  return (
    <PriceSheet
      open={open}
      onOpenChange={onOpenChange}
      data-testid="dialog-auto-applied"
      title={copy.title}
      footer={
        <Button tone="secondary" id="dialog-auto-applied-close" onClick={() => onOpenChange(false)}>
          {copy.close}
        </Button>
      }
    >
      <ul className="prices-lines" id="dialog-auto-applied-list">
        {rows.map(({ item, productName, variantLabel, destinationLabel }) => (
          <li key={item.id}>
            <span>
              {productName === null ? <AbsentValue label={copy.productNotFound} /> : productName}
              {variantLabel ? `, ${variantLabel}` : ''}
              <small>
                {destinationLabel}, <TimeDisplay iso={item.appliedAt} format="relative" />
              </small>
            </span>
            <span className="prices-num">
              {item.oldAmount === null ? null : <s>{formatAmount(item.oldAmount, item.currency)}</s>}{' '}
              <strong>{formatAmount(item.newAmount, item.currency)}</strong>
            </span>
          </li>
        ))}
      </ul>
    </PriceSheet>
  );
}
