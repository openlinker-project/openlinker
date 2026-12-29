/**
 * AcceptPriceChangeDialog (#3148, redesigned in #3152, ADR-072)
 *
 * The new price, the current one, and one optional choice: publish later
 * changes in this channel without asking. That choice is shown to admins only,
 * because both it and its Undo write `Connection.config`, an admin surface.
 *
 * @module apps/web/src/features/price-changes/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { PriceSheet } from '../../../shared/ui/price-screen';
import { useIsAdmin } from '../../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { PriceChangeItem } from '../api/price-changes.types';

interface AcceptPriceChangeDialogProps {
  item: PriceChangeItem | null;
  isConfirming?: boolean;
  onClose: () => void;
  onConfirm: (item: PriceChangeItem, optInAutomatic: boolean) => void;
}

export function AcceptPriceChangeDialog({
  item,
  isConfirming = false,
  onClose,
  onConfirm,
}: AcceptPriceChangeDialogProps): ReactElement | null {
  const [automatic, setAutomatic] = useState(false);
  const isAdmin = useIsAdmin();
  const format = useFormat();
  const copy = useMessages('price-changes').publishDialogs;
  useEffect(() => setAutomatic(false), [item]);
  if (!item) return null;
  const currency = item.destinationCurrency ?? undefined;
  const channel = { channel: item.destinationLabel };
  return (
    <PriceSheet
      open
      onOpenChange={onClose}
      data-testid="dialog-single-accept"
      title={interpolate(copy.acceptTitle, channel)}
      description={item.productName}
      footer={
        <>
          <Button tone="secondary" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button disabled={isConfirming} onClick={() => onConfirm(item, automatic)}>
            {copy.publish}
          </Button>
        </>
      }
    >
      <p className="prices-swap">
        <strong>{format.money(item.computedNewAmount, currency)}</strong>
        {item.computedOldAmount === null ? null : (
          <s aria-label={interpolate(copy.current, { price: format.money(item.computedOldAmount, currency) })}>
            {format.money(item.computedOldAmount, currency)}
          </s>
        )}
      </p>
      {isAdmin ? (
        <label className="prices-tick">
          <input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} />
          {interpolate(copy.automaticOne, channel)}
        </label>
      ) : null}
    </PriceSheet>
  );
}
