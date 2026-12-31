/**
 * EditPriceChangeDialog (#3148, redesigned in #3152, ADR-072)
 *
 * One price typed by hand. An empty, ambiguous or non-positive amount blocks
 * the button; a price far from the rule's own only warns. Parsing goes through
 * `parseLocalizedAmount`, which refuses "1,234" instead of guessing between a
 * thousands separator and three decimals.
 *
 * @module apps/web/src/features/price-changes/components
 */
import { useEffect, useId, useState, type ReactElement } from 'react';
import { Button, Input } from '@openlinker/ui';
import { PriceSheet, UnitField } from '../../../shared/ui/price-screen';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { PriceChangeItem } from '../api/price-changes.types';
import { clampToStorablePrecision, parseLocalizedAmount } from '../lib/price-amount';

interface EditPriceChangeDialogProps {
  item: PriceChangeItem | null;
  isConfirming?: boolean;
  onClose: () => void;
  onConfirm: (item: PriceChangeItem, manualPriceOverride: number) => void;
}

/** Beyond this share of the rule's price the field warns, without blocking. */
const DEVIATION_WARN_THRESHOLD = 0.3;

export function EditPriceChangeDialog({
  item,
  isConfirming = false,
  onClose,
  onConfirm,
}: EditPriceChangeDialogProps): ReactElement | null {
  const [raw, setRaw] = useState('');
  const copy = useMessages('price-changes').publishDialogs;
  const format = useFormat();
  const id = useId();
  useEffect(() => {
    // Plain digits with the locale's own decimal mark: a grouped "1 234,56" is harder to edit.
    if (item) setRaw(format.number(item.computedNewAmount, { useGrouping: false, maximumFractionDigits: 4 }));
  }, [item]);
  if (!item) return null;

  const currency = item.destinationCurrency ?? undefined;
  const parsed = parseLocalizedAmount(raw);
  const error =
    /\d/.test(raw) && !Number.isFinite(parsed)
      ? copy.ambiguous
      : !(parsed > 0)
        ? copy.enterPrice
        : null;
  const far =
    error === null &&
    item.computedNewAmount > 0 &&
    Math.abs(parsed - item.computedNewAmount) / item.computedNewAmount > DEVIATION_WARN_THRESHOLD;
  const rulePrice = interpolate(copy.rulePrice, { price: format.money(item.computedNewAmount, currency) });

  return (
    <PriceSheet
      open
      onOpenChange={onClose}
      data-testid="dialog-edit-price"
      title={interpolate(copy.editTitle, { channel: item.destinationLabel })}
      description={
        item.computedOldAmount === null
          ? item.productName
          : interpolate(copy.editDescription, {
              product: item.productName,
              price: format.money(item.computedOldAmount, currency),
            })
      }
      footer={
        <>
          <Button tone="secondary" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={error !== null || isConfirming}>
            {copy.publish}
          </Button>
        </>
      }
    >
      <form
        id={`${id}-form`}
        className="prices-field"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (error === null && !isConfirming) {
            onConfirm(item, clampToStorablePrecision(parsed, item.destinationCurrency));
          }
        }}
      >
        <label htmlFor={id}>{copy.priceLabel}</label>
        <UnitField unit={item.destinationCurrency ?? ''} wide>
          <Input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={raw}
            invalid={error !== null}
            aria-invalid={error !== null}
            aria-describedby={`${id}-hint`}
            onChange={(event) => setRaw(event.target.value)}
          />
        </UnitField>
        <p
          id={`${id}-hint`}
          className={error ? 'prices-hint prices-hint--bad' : 'prices-hint'}
          role={error ? 'alert' : undefined}
        >
          {error ?? (far ? `${copy.farFromRule} ${rulePrice}` : rulePrice)}
        </p>
      </form>
    </PriceSheet>
  );
}
