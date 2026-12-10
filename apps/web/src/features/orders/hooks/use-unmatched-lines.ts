/**
 * Unmatched lines of one order (#4461)
 *
 * Owns what the order-detail page needs about lines with no catalogue product:
 * which lines they are, the card state they put the sales document in, the open
 * dialog, and the undo. The card state:
 *
 * - `awaiting` - a line still matches no product and was not processed without one;
 * - `checking` - every such line was matched or processed, and the order is being
 *   read again (the record still says `awaiting_mapping` until that run lands);
 * - `accepted` - the order went through with a line processed without a product.
 *
 * A multipack hold is also `awaiting_mapping` but is not about matching: it has
 * its own banner, so it never reads as unmatched here.
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useCallback, useEffect, useState } from 'react';
import type { OrderRecord, UnmatchedLineAcceptance, UnmatchedOrderLine } from '../api/orders.types';
import { useOrderQuery } from './use-order-query';
import { useUnmatchedLinesQuery } from './use-unmatched-lines-query';
import { useUndoUnmatchedAcceptanceMutation } from './use-undo-unmatched-acceptance-mutation';

const UNMATCHED_PRODUCT_PREFIX = 'unmatched:';
/** How often, and for how long, the page re-reads an order that is being checked. */
const CHECK_INTERVAL_MS = 3000;
const CHECK_BUDGET_MS = 60000;

export type UnmatchedCardState = 'awaiting' | 'checking' | 'accepted' | null;

export type UnmatchedDialog = { kind: 'match'; lineId: string } | { kind: 'process' } | null;

export interface UnmatchedLinesController {
  cardState: UnmatchedCardState;
  /** Lines still waiting for a match (not processed without a product). */
  openLines: UnmatchedOrderLine[];
  acceptances: UnmatchedLineAcceptance[];
  dialog: UnmatchedDialog;
  openMatch: (lineId?: string) => void;
  openProcess: () => void;
  closeDialog: () => void;
  undo: () => Promise<void>;
  undoPending: boolean;
  undoError: Error | null;
}

/** Whether any snapshot line carries the synthetic product id of a line with no product. */
function hasUnmatchedItem(snapshot: unknown): boolean {
  const items = (snapshot as { items?: unknown } | null)?.items;
  return (
    Array.isArray(items) &&
    items.some((item: unknown) => {
      const productId = (item as { productId?: unknown } | null)?.productId;
      return typeof productId === 'string' && productId.startsWith(UNMATCHED_PRODUCT_PREFIX);
    })
  );
}

/** `order` is `undefined` while the page is loading: the hook runs before the page's early returns. */
export function useUnmatchedLines(
  order:
    | Pick<OrderRecord, 'internalOrderId' | 'recordStatus' | 'multipackHolds' | 'orderSnapshot'>
    | undefined,
): UnmatchedLinesController {
  const awaitingRecord =
    order?.recordStatus === 'awaiting_mapping' && (order.multipackHolds?.length ?? 0) === 0;
  const undoMutation = useUndoUnmatchedAcceptanceMutation();
  const [dialog, setDialog] = useState<UnmatchedDialog>(null);
  // After an undo the order goes back to waiting only once its re-read lands.
  const [undoRecheck, setUndoRecheck] = useState(false);
  const [budgetSpent, setBudgetSpent] = useState(false);
  // State, not derived: the lines read below needs it before `checking` can be known. One render of lag.
  const [pollMs, setPollMs] = useState<number | false>(false);

  const query = useUnmatchedLinesQuery(
    order?.internalOrderId,
    awaitingRecord || hasUnmatchedItem(order?.orderSnapshot),
    pollMs,
  );
  // A second observer of the order-detail read: only it polls, and TanStack stops it on unmount.
  useOrderQuery(pollMs === false ? '' : (order?.internalOrderId ?? ''), pollMs);

  const acceptances = query.data?.acceptances ?? [];
  const accepted = new Set(acceptances.map((row) => row.lineId));
  const openLines = (query.data?.lines ?? []).filter((line) => !accepted.has(line.lineId));

  const cardState: UnmatchedCardState = awaitingRecord
    ? query.data === undefined || openLines.length > 0
      ? 'awaiting'
      : 'checking'
    : order?.recordStatus === 'ready' && acceptances.length > 0
      ? 'accepted'
      : null;

  // The re-read runs as a job: poll this order's two reads until it lands, within a budget.
  const checking = cardState === 'checking' || undoRecheck;
  useEffect(() => {
    if (!checking) return undefined;
    setBudgetSpent(false);
    const timer = window.setTimeout(() => {
      setBudgetSpent(true);
      setUndoRecheck(false);
    }, CHECK_BUDGET_MS);
    return () => window.clearTimeout(timer);
  }, [checking]);
  useEffect(() => {
    setPollMs(checking && !budgetSpent ? CHECK_INTERVAL_MS : false);
  }, [checking, budgetSpent]);
  useEffect(() => {
    if (undoRecheck && cardState === 'awaiting') setUndoRecheck(false);
  }, [undoRecheck, cardState]);

  const openMatch = useCallback(
    (lineId?: string) => {
      const target = lineId ?? openLines[0]?.lineId;
      if (target !== undefined) setDialog({ kind: 'match', lineId: target });
    },
    [openLines],
  );

  return {
    cardState,
    openLines,
    acceptances,
    dialog,
    openMatch,
    openProcess: () => setDialog({ kind: 'process' }),
    closeDialog: () => setDialog(null),
    undo: async () => {
      if (order === undefined) return;
      await undoMutation.mutateAsync(order.internalOrderId);
      setUndoRecheck(true);
    },
    undoPending: undoMutation.isPending,
    undoError: undoMutation.error,
  };
}
