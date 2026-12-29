/**
 * useUnmatchedLines polling tests (#4544 review): the re-read of an order being
 * checked stops at its budget, the undo recheck ends once the order is waiting
 * again, and nothing keeps a timer after unmount.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UnmatchedLineAcceptance, UnmatchedOrderLine } from '../api/orders.types';
import { useUnmatchedLines } from './use-unmatched-lines';

const queryData: {
  current: { lines: UnmatchedOrderLine[]; acceptances: UnmatchedLineAcceptance[] } | undefined;
} = { current: undefined };
const unmatchedQuery = vi.fn();
const orderQuery = vi.fn();
const undoMutateAsync = vi.fn().mockResolvedValue(undefined);

vi.mock('./use-unmatched-lines-query', () => ({
  useUnmatchedLinesQuery: (...args: unknown[]) => {
    unmatchedQuery(...args);
    return { data: queryData.current };
  },
}));
vi.mock('./use-order-query', () => ({
  useOrderQuery: (...args: unknown[]) => orderQuery(...args),
}));
vi.mock('./use-undo-unmatched-acceptance-mutation', () => ({
  useUndoUnmatchedAcceptanceMutation: () => ({
    mutateAsync: undoMutateAsync,
    isPending: false,
    error: null,
  }),
}));

const LINE = { lineId: 'line-1', name: 'Mug', sku: null } as UnmatchedOrderLine;
const ACCEPTANCE = { lineId: 'line-1', taxRate: null } as UnmatchedLineAcceptance;

type Order = NonNullable<Parameters<typeof useUnmatchedLines>[0]>;

function order(recordStatus: Order['recordStatus']): Order {
  return {
    internalOrderId: 'ol_order_1',
    recordStatus,
    multipackHolds: [],
    orderSnapshot: null,
  } as unknown as Order;
}

/** The poll interval the hook passed to the lines read on its last render. */
function pollMs(): unknown {
  return unmatchedQuery.mock.calls.at(-1)?.[2];
}

describe('useUnmatchedLines polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    unmatchedQuery.mockClear();
    orderQuery.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should stop re-reading a checked order once the budget is spent', () => {
    // Every unmatched line was processed, but the record still says awaiting_mapping.
    queryData.current = { lines: [LINE], acceptances: [ACCEPTANCE] };
    const { result } = renderHook(() => useUnmatchedLines(order('awaiting_mapping')));

    expect(result.current.cardState).toBe('checking');
    expect(pollMs()).toBe(3000);
    expect(orderQuery).toHaveBeenLastCalledWith('ol_order_1', 3000);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(pollMs()).toBe(false);
    expect(orderQuery).toHaveBeenLastCalledWith('', false);
  });

  it('should end the undo recheck once the order is waiting again', async () => {
    queryData.current = { lines: [LINE], acceptances: [ACCEPTANCE] };
    const { result, rerender } = renderHook(({ o }) => useUnmatchedLines(o), {
      initialProps: { o: order('ready') },
    });
    expect(result.current.cardState).toBe('accepted');
    expect(pollMs()).toBe(false);

    await act(async () => {
      await result.current.undo();
    });
    expect(pollMs()).toBe(3000);

    // The re-read landed: the line is open again and the order waits for a match.
    queryData.current = { lines: [LINE], acceptances: [] };
    rerender({ o: order('awaiting_mapping') });

    expect(result.current.cardState).toBe('awaiting');
    expect(pollMs()).toBe(false);
  });

  it('should leave no timer behind after unmount', () => {
    queryData.current = { lines: [LINE], acceptances: [ACCEPTANCE] };
    const { unmount } = renderHook(() => useUnmatchedLines(order('awaiting_mapping')));
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
