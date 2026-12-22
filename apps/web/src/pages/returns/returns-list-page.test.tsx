/**
 * ReturnsListPage (#4624 E7): the list from the RMA v2 mockup.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../test/test-utils';
import { getMessages, interpolate } from '../../shared/i18n';
import type { ReturnListItem, ReturnListResult } from '../../features/returns';
import { ReturnsListPage } from './returns-list-page';

const COPY = getMessages('returns').rmaList;

afterEach(cleanup);

function row(over: Partial<ReturnListItem> = {}): ReturnListItem {
  return {
    id: 'ol_return_1',
    sourceConnectionId: 'conn_1',
    externalReturnId: 'R-1',
    internalOrderId: 'ol_order_1',
    externalOrderId: '1042',
    origin: 'source_ingested',
    bucket: 'attributed',
    rawStatus: null,
    openedAt: null,
    authorizedAt: '2026-12-20T00:00:00.000Z',
    declinedAt: null,
    closedAt: null,
    sourceCancelledAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    counters: {
      lineCount: 2,
      notReturnedLineCount: 0,
      quantityAdvised: 2,
      notReturnedQuantityAdvised: 0,
      quantityReceived: 2,
      quantityRestocked: 2,
      quantityScrapped: 0,
    },
    restockBlocked: null,
    summary: {
      number: 'A-4471-Z1',
      product: 'Koszulka Adidas Essentials, M',
      more: 1,
      imageUrl: null,
      amount: 178.32,
      currency: 'PLN',
      buyer: 'Anna Kowalska',
      refundDueAt: new Date(Date.now() + 2 * 86_400_000 - 60_000).toISOString(),
    },
    ...over,
  };
}

function result(items: ReturnListItem[]): ReturnListResult {
  return {
    items,
    total: items.length,
    limit: 50,
    offset: 0,
    stageCounts: null,
    segmentCounts: null,
    tabCounts: { todo: items.length, dispute: 0, transit: 6, closed: 214 },
    droppedCount: 0,
    envelopeUnreadable: false,
  } as unknown as ReturnListResult;
}

function setup(items: ReturnListItem[] = [row()]) {
  const list = vi.fn().mockResolvedValue(result(items));
  const confirmRefund = vi.fn().mockResolvedValue({ moneyState: 'refunded' });
  const apiClient = createMockApiClient({
    returns: { list, confirmRefund },
    connections: { list: vi.fn().mockResolvedValue([{ id: 'conn_1', name: 'Allegro', enabledCapabilities: ['OrderSource'] }]) },
  });
  renderWithProviders(<ReturnsListPage />, { apiClient, route: '/returns', sessionAdapter: createAuthenticatedSessionAdapter() });
  return { list, confirmRefund };
}

describe('ReturnsListPage', () => {
  it('should show each return with what to do next, its amount and its deadline', async () => {
    setup();
    const tableRow = await screen.findByRole('row', { name: /A-4471-Z1/ });
    expect(within(tableRow).getByText('Koszulka Adidas Essentials, M')).toBeInTheDocument();
    expect(within(tableRow).getByText('Anna Kowalska')).toBeInTheDocument();
    expect(within(tableRow).getByText(COPY.next.refund)).toBeInTheDocument();
    expect(within(tableRow).getByText(/178[.,]32/)).toBeInTheDocument();
    expect(within(tableRow).getByText(/(za|in) 2 (dni|days)/)).toBeInTheDocument();
  });

  it('should count the tabs and ask the server for the one picked', async () => {
    const { list } = setup();
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(COPY.tabs.transit) }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'transit' }), expect.anything()));
    expect(screen.getByRole('button', { name: new RegExp(COPY.tabs.closed) })).toHaveTextContent('214');
  });

  it('should send the search to the server', async () => {
    const { list } = setup();
    await userEvent.type(await screen.findByRole('searchbox', { name: COPY.searchLabel }), 'Kowalska');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Kowalska' }), expect.anything()));
  });

  it('should refund the ticked returns from the bulk bar', async () => {
    const { confirmRefund } = setup();
    await userEvent.click(await screen.findByRole('checkbox', { name: interpolate(COPY.selectRow, { id: 'A-4471-Z1' }) }));
    await userEvent.click(screen.getByRole('button', { name: interpolate(COPY.bulk.refund, { n: 1 }) }));
    await waitFor(() =>
      expect(confirmRefund).toHaveBeenCalledWith('ol_return_1', { amount: '178.32', currency: 'PLN', reason: 'withdrawal' })
    );
  });

  it('should say there is nothing to do on an empty to-do tab', async () => {
    setup([]);
    expect(await screen.findByText(COPY.emptyTitle)).toBeInTheDocument();
  });

  it('should mark a complaint and give its deadline consequence', async () => {
    setup([
      row({
        kind: 'complaint',
        complaint: {
          deadlineAt: new Date(Date.now() + 3 * 86_400_000 - 60_000).toISOString(),
          deadlineEffect: 'deemed-accepted',
          customerWants: 'exchange',
          itemReturn: 'not_required',
          itemReturnAt: null,
          decision: null,
          decisionAt: null,
          decisionMessage: null,
        },
      }),
    ]);
    const tableRow = await screen.findByRole('row', { name: /A-4471-Z1/ });
    expect(within(tableRow).getByText(COPY.complaintMark)).toBeInTheDocument();
    expect(within(tableRow).getByText(COPY.next.decide)).toBeInTheDocument();
    expect(within(tableRow).getByText(COPY.due.afterAccepted)).toBeInTheDocument();
  });
});
