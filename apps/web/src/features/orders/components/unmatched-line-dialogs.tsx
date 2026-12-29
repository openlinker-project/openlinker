/**
 * Unmatched line dialogs (#4461)
 *
 * The two ways out of an order whose line matches no catalogue product:
 * match the offer to a product (every waiting order from that offer is then
 * checked again), or process the line without a product. The second asks for a
 * VAT rate only when the channel reported none; the channel's own rate is
 * shown, not editable.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormField,
  Select,
} from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useToast } from '../../../shared/ui/toast-provider';
import { BundleVariantPicker, type BundleProductChoice } from '../../bundles';
import type { UnmatchedOrderLine } from '../api/orders.types';
import { useMatchUnmatchedOfferMutation } from '../hooks/use-match-unmatched-offer-mutation';
import { useAcceptUnmatchedLinesMutation } from '../hooks/use-accept-unmatched-lines-mutation';

/** The rate codes an operator can pick; `zw` is the exempt code. */
const VAT_RATES = ['23', '8', '5', '0', 'zw'] as const;

function rateLabel(rate: string, exemptLabel: string): string {
  return rate === 'zw' ? exemptLabel : `${rate}%`;
}

export interface MatchProductDialogProps {
  internalOrderId: string;
  line: UnmatchedOrderLine;
  channelName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Switches to processing the line without a product. */
  onProcessWithout: () => void;
}

export function MatchProductDialog({
  internalOrderId,
  line,
  channelName,
  open,
  onOpenChange,
  onProcessWithout,
}: MatchProductDialogProps): ReactElement {
  const copy = useMessages('orders').unmatched;
  const { showToast } = useToast();
  const plural = usePlural();
  const mutation = useMatchUnmatchedOfferMutation();
  const [choice, setChoice] = useState<BundleProductChoice | null>(null);

  const close = (next: boolean): void => {
    if (!next) {
      setChoice(null);
      mutation.reset();
    }
    onOpenChange(next);
  };

  const submit = async (): Promise<void> => {
    if (choice === null) return;
    try {
      const result = await mutation.mutateAsync({
        internalOrderId,
        lineId: line.lineId,
        variantId: choice.variantId,
      });
      showToast({
        tone: 'success',
        title: copy.match.doneTitle,
        description:
          (result.otherOrdersEnqueued ?? 0) > 0
            ? plural(result.otherOrdersEnqueued ?? 0, copy.match.doneOthers)
            : copy.match.done,
      });
      close(false);
    } catch {
      // Shown in the Alert below.
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="unmatched-dialog" data-testid="unmatched-match-dialog">
        <DialogTitle>{copy.match.title}</DialogTitle>
        <DialogDescription>
          {line.externalOfferId
            ? interpolate(copy.match.description, { channel: channelName, offer: line.externalOfferId })
            : copy.match.descriptionNoOffer}
        </DialogDescription>
        <p className="unmatched-dialog__line">
          <strong>{line.name ?? line.sku ?? line.lineId}</strong>
        </p>
        <BundleVariantPicker
          label={copy.match.searchLabel}
          placeholder={copy.match.searchPlaceholder}
          onPick={setChoice}
          testIdPrefix="unmatched-match"
        />
        {choice ? (
          <p className="unmatched-dialog__choice" data-testid="unmatched-match-choice">
            {copy.match.chosen} <strong>{choice.name}</strong>
            {choice.sku ? <code> {choice.sku}</code> : null}
          </p>
        ) : null}
        <p className="unmatched-dialog__note">{copy.match.note}</p>
        {mutation.error ? (
          <Alert tone="error">
            {describeApiError(mutation.error, 'orders')}
          </Alert>
        ) : null}
        <DialogFooter>
          <Button tone="ghost" onClick={onProcessWithout}>
            {copy.processWithout}
          </Button>
          <Button tone="secondary" onClick={() => close(false)}>
            {copy.cancel}
          </Button>
          <Button
            tone="primary"
            disabled={choice === null || mutation.isPending}
            onClick={() => void submit()}
          >
            {mutation.isPending ? copy.match.submitting : copy.match.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface ProcessWithoutProductDialogProps {
  internalOrderId: string;
  lines: readonly UnmatchedOrderLine[];
  /** Order lines that ARE matched: the destination shop then refuses the order. */
  matchedLineCount: number;
  channelName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProcessWithoutProductDialog({
  internalOrderId,
  lines,
  matchedLineCount,
  channelName,
  open,
  onOpenChange,
}: ProcessWithoutProductDialogProps): ReactElement {
  const copy = useMessages('orders').unmatched;
  const { showToast } = useToast();
  const mutation = useAcceptUnmatchedLinesMutation();
  const [rates, setRates] = useState<Record<string, string>>({});
  const ready = lines.every((line) => line.channelTaxRate !== null || (rates[line.lineId] ?? '') !== '');

  const close = (next: boolean): void => {
    if (!next) {
      setRates({});
      mutation.reset();
    }
    onOpenChange(next);
  };

  const submit = async (): Promise<void> => {
    try {
      await mutation.mutateAsync({
        internalOrderId,
        lines: lines.map((line) => ({
          lineId: line.lineId,
          taxRate: line.channelTaxRate === null ? (rates[line.lineId] ?? null) : null,
        })),
      });
      showToast({ tone: 'success', title: copy.process.doneTitle, description: copy.process.done });
      close(false);
    } catch {
      // Shown in the Alert below.
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="unmatched-dialog" data-testid="unmatched-process-dialog">
        <DialogTitle>{copy.process.title}</DialogTitle>
        <DialogDescription>{interpolate(copy.process.description, { channel: channelName })}</DialogDescription>
        {lines.map((line) => (
          <div key={line.lineId} className="unmatched-dialog__item">
            <p className="unmatched-dialog__line">
              <strong>{line.name ?? line.sku ?? line.lineId}</strong>
              <span className="unmatched-dialog__meta">
                {line.externalOfferId
                  ? interpolate(copy.process.lineMeta, {
                      offer: line.externalOfferId,
                      quantity: String(line.quantity),
                    })
                  : interpolate(copy.process.lineMetaNoOffer, { quantity: String(line.quantity) })}
              </span>
            </p>
            <FormField
              label={copy.process.rateLabel}
              name={`unmatched-rate-${line.lineId}`}
              description={
                line.channelTaxRate !== null
                  ? interpolate(copy.process.rateFromChannel, { channel: channelName })
                  : interpolate(copy.process.rateMissing, { channel: channelName })
              }
            >
              <Select
                value={line.channelTaxRate ?? rates[line.lineId] ?? ''}
                disabled={line.channelTaxRate !== null}
                onChange={(event) =>
                  setRates((current) => ({ ...current, [line.lineId]: event.target.value }))
                }
              >
                {line.channelTaxRate !== null &&
                !(VAT_RATES as readonly string[]).includes(line.channelTaxRate) ? (
                  <option value={line.channelTaxRate}>{line.channelTaxRate}</option>
                ) : null}
                <option value="" disabled>
                  {copy.process.ratePlaceholder}
                </option>
                {VAT_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rateLabel(rate, copy.process.rateExempt)}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
        ))}
        <ul className="unmatched-dialog__effects">
          <li>{copy.process.effectDocument}</li>
          <li>{copy.process.effectStock}</li>
          {matchedLineCount > 0 ? (
            <li className="unmatched-dialog__warn">{copy.process.effectShopMixed}</li>
          ) : (
            <li>{copy.process.effectShop}</li>
          )}
          <li>{copy.process.effectUndo}</li>
        </ul>
        {mutation.error ? (
          <Alert tone="error">
            {describeApiError(mutation.error, 'orders')}
          </Alert>
        ) : null}
        <DialogFooter>
          <Button tone="secondary" onClick={() => close(false)}>
            {copy.cancel}
          </Button>
          <Button
            tone="primary"
            disabled={!ready || mutation.isPending}
            onClick={() => void submit()}
          >
            {mutation.isPending ? copy.process.submitting : copy.process.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
