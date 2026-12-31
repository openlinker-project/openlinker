/**
 * BulkAcceptPriceChangesDialog (#3148, redesigned in #3152, ADR-072)
 *
 * Every price that will go out, and one consent for all their channels. The
 * consent is admin-only for the reason `AcceptPriceChangeDialog` states.
 *
 * @module apps/web/src/features/price-changes/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { PriceSheet } from '../../../shared/ui/price-screen';
import { useIsAdmin } from '../../../shared/auth/use-permission';
import { useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { PriceChangeItem } from '../api/price-changes.types';

interface BulkAcceptPriceChangesDialogProps {
  /** The rows as they stood when the dialog opened; `null` while it is closed. */
  items: PriceChangeItem[] | null;
  isConfirming?: boolean;
  onClose: () => void;
  onConfirm: (items: PriceChangeItem[], optInAutomatic: boolean) => void;
}

export function BulkAcceptPriceChangesDialog({
  items,
  isConfirming = false,
  onClose,
  onConfirm,
}: BulkAcceptPriceChangesDialogProps): ReactElement | null {
  const [automatic, setAutomatic] = useState(false);
  const isAdmin = useIsAdmin();
  const format = useFormat();
  const plural = usePlural();
  const copy = useMessages('price-changes').publishDialogs;
  useEffect(() => setAutomatic(false), [items]);
  if (!items) return null;
  return (
    <PriceSheet
      open
      onOpenChange={onClose}
      data-testid="dialog-bulk-accept"
      title={plural(items.length, copy.bulkTitle)}
      description={format.list([...new Set(items.map((item) => item.destinationLabel))], 'unit')}
      footer={
        <>
          <Button tone="secondary" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button disabled={isConfirming} onClick={() => onConfirm(items, automatic)}>
            {copy.publish}
          </Button>
        </>
      }
    >
      <ul className="prices-lines">
        {items.map((item) => (
          <li key={item.id}>
            <span>
              {item.productName}
              <small>{item.destinationLabel}</small>
            </span>
            <span className="prices-num">
              {item.computedOldAmount === null ? null : (
                <s>{format.money(item.computedOldAmount, item.destinationCurrency ?? undefined)}</s>
              )}{' '}
              <strong>{format.money(item.computedNewAmount, item.destinationCurrency ?? undefined)}</strong>
            </span>
          </li>
        ))}
      </ul>
      {isAdmin ? (
        <label className="prices-tick">
          <input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} />
          {copy.automaticMany}
        </label>
      ) : null}
    </PriceSheet>
  );
}
