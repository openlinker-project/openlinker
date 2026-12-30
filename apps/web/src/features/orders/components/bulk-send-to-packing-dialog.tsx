/**
 * Bulk "send to packing" dialog (#4463)
 *
 * Confirm, then one result row per order. Orders the list already knows are
 * shipped are skipped before the request (nothing to pack); every other order
 * goes to the server, which runs the same routing path as for one order and
 * answers each row with its own outcome and reason.
 *
 * @module apps/web/src/features/orders/components
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';

import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@openlinker/ui';
import type {
  BulkSendOrdersToPackingResult,
  SendOrderToPackingResult,
} from '../api/order-bulk-actions.types';
import type { OrderRecord } from '../api/orders.types';
import { useBulkSendToPackingMutation } from '../hooks/use-bulk-order-actions';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { bulkShipBlock, countBulkShipBlocks, type BulkShipBlock } from '../lib/bulk-ship-block';
import { BulkResultRows, type BulkResultRow } from './bulk-result-rows';
import { describeApiError } from '../../../shared/api/describe-api-error';

export interface BulkSendToPackingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: readonly OrderRecord[];
  onComplete?: () => void;
}

const DETAIL_KEY = {
  shipped: 'order-shipped',
  hasLabel: 'order-has-label',
  held: 'order-held',
  cancelled: 'order-cancelled',
} as const satisfies Record<BulkShipBlock, string>;

export function BulkSendToPackingDialog({
  open,
  onOpenChange,
  orders,
  onComplete,
}: BulkSendToPackingDialogProps): ReactElement {
  const mutation = useBulkSendToPackingMutation();
  const COPY = useMessages('orders').bulkActions.sendToPacking;
  const reasonCopy = useMessages('orders').bulkActions.leftOut;
  const plural = usePlural();
  const format = useFormat();
  const [result, setResult] = useState<BulkSendOrdersToPackingResult | null>(null);
  // Captured at submit: `onComplete` clears the list selection, which empties `orders`.
  const [skipped, setSkipped] = useState<{ orderId: string; reason: BulkShipBlock }[]>([]);
  const [takeOverFromShop, setTakeOverFromShop] = useState(false);
  const { reset: resetMutation } = mutation;
  const leftOut = useMemo(
    () =>
      orders.flatMap((o) => {
        const reason = bulkShipBlock(o);
        return reason === null ? [] : [{ orderId: o.internalOrderId, reason }];
      }),
    [orders],
  );
  const candidates = useMemo(() => orders.filter((o) => bulkShipBlock(o) === null), [orders]);

  useEffect(() => {
    if (open) {
      resetMutation();
      setResult(null);
      setSkipped([]);
      setTakeOverFromShop(false);
    }
  }, [open, resetMutation]);

  function toRow(row: SendOrderToPackingResult): BulkResultRow {
    const details = COPY.details as Record<string, string | undefined>;
    // A reason this build has no copy for is a machine code, never operator text.
    const reasonText = row.reason ? (details[row.reason] ?? COPY.details.unknownReason) : null;
    switch (row.outcome) {
      case 'routed':
        return {
          orderId: row.orderId,
          tone: 'success',
          label: COPY.rows.routed,
          detail: row.locationNames && row.locationNames.length > 0 ? row.locationNames.join(', ') : null,
        };
      case 'already-routed':
        return {
          orderId: row.orderId,
          tone: 'neutral',
          label: COPY.rows.alreadyRouted,
          detail: COPY.details.alreadyRouted,
        };
      case 'held':
        return (row.detail ?? '').startsWith('plan-carries-unfulfillable')
          ? { orderId: row.orderId, tone: 'warning', label: COPY.rows.waitingForStock }
          : { orderId: row.orderId, tone: 'warning', label: COPY.rows.held };
      case 'skipped':
      case 'refused':
        return { orderId: row.orderId, tone: 'neutral', label: COPY.rows.skipped, detail: reasonText };
      case 'not-found':
        return {
          orderId: row.orderId,
          tone: 'error',
          label: COPY.rows.failed,
          detail: COPY.details.notFound,
        };
      default:
        return {
          orderId: row.orderId,
          tone: 'error',
          label: COPY.rows.failed,
          detail: (row.reason && details[row.reason]) ?? row.reason ?? null,
        };
    }
  }

  if (result !== null) {
    const rows: BulkResultRow[] = [
      ...result.results.map(toRow),
      ...skipped.map(({ orderId, reason }) => ({
        orderId,
        tone: 'neutral' as const,
        label: COPY.rows.skipped,
        detail: COPY.details[DETAIL_KEY[reason]],
      })),
    ];
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="bulk-dispatch" data-testid="orders-bulk-packing-dialog">
          <DialogTitle>
            {plural(result.total + skipped.length, COPY.resultTitle, { sent: result.routed })}
          </DialogTitle>
          <BulkResultRows rows={rows} testId="orders-bulk-packing-results" />
          <DialogFooter>
            <Button
              tone="primary"
              data-testid="orders-bulk-packing-close"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {COPY.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="order-hold-dialog" data-testid="orders-bulk-packing-dialog">
        <DialogTitle>{plural(candidates.length, COPY.title)}</DialogTitle>
        <DialogDescription>{COPY.description}</DialogDescription>
        {mutation.isError ? (
          <Alert tone="error" title={COPY.requestError} data-testid="orders-bulk-packing-error">
            {describeApiError(mutation.error, 'orders')}
          </Alert>
        ) : null}
        {candidates.length === 0 ? (
          <Alert tone="info" data-testid="orders-bulk-packing-nothing">
            {COPY.nothingToDo}
          </Alert>
        ) : leftOut.length > 0 ? (
          <p data-testid="orders-bulk-packing-plan">
            {interpolate(COPY.leftOut, {
              reasons: format.list(
                countBulkShipBlocks(orders).map(({ reason, count }) => plural(count, reasonCopy[reason])),
                'unit',
              ),
            })}
          </p>
        ) : null}
        {candidates.length > 0 ? (
          <>
            <label className="order-cancel-check">
              <input
                type="checkbox"
                data-testid="orders-bulk-packing-takeover"
                checked={takeOverFromShop}
                onChange={(event) => {
                  setTakeOverFromShop(event.target.checked);
                }}
              />
              <span>{COPY.takeOverLabel}</span>
            </label>
            <p className="muted-text">{COPY.takeOverHelp}</p>
          </>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            tone="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {COPY.cancel}
          </Button>
          <Button
            tone="primary"
            disabled={candidates.length === 0 || mutation.isPending}
            data-testid="orders-bulk-packing-submit"
            onClick={() => {
              mutation.mutate(
                { orderIds: candidates.map((o) => o.internalOrderId), takeOverFromShop },
                {
                  onSuccess: (data) => {
                    setSkipped(leftOut);
                    setResult(data);
                    onComplete?.();
                  },
                },
              );
            }}
          >
            {mutation.isPending ? COPY.submitting : plural(candidates.length, COPY.submit)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
