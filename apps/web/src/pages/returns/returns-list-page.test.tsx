/**
 * ReturnsListPage (#4624 E7): the list from the RMA v2 mockup.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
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

function setup(items: ReturnListItem[] = [row()], route = '/returns', salesSpaces: unknown[] = []) {
  const list = vi.fn().mockResolvedValue(result(items));
  const confirmRefund = vi.fn().mockResolvedValue({ moneyState: 'refunded' });
  const apiClient = createMockApiClient({
    returns: { list, confirmRefund },
    salesSpaces: { list: vi.fn().mockResolvedValue(salesSpaces) },
    connections: {
      list: vi
        .fn()
        .mockResolvedValue([
          { id: 'conn_1', name: 'Allegro', enabledCapabilities: ['OrderSource'] },
        ]),
    },
  });
  renderWithProviders(<ReturnsListPage />, {
    apiClient,
    route,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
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

  it('should ask the server for the view the address names', async () => {
    const { list } = setup([row()], '/returns?tab=transit');
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ tab: 'transit' }),
        expect.anything()
      )
    );
  });

  it('should ask the server for the space the address names, and drop it from its pill', async () => {
    const { list } = setup(undefined, '/returns?salesSpaceId=s1&sourceConnectionId=conn_1', [
      { id: 's1', name: 'Kwiaciarnia', isDefault: false },
    ]);
    await waitFor(() =>
      expect(list.mock.lastCall?.[0]).toMatchObject({ salesSpaceId: 's1', sourceConnectionId: 'conn_1' })
    );
    await userEvent.click(await screen.findByRole('button', { name: /Kwiaciarnia/ }));
    await waitFor(() => {
      expect(list.mock.lastCall?.[0]).not.toHaveProperty('salesSpaceId');
      expect(list.mock.lastCall?.[0]).not.toHaveProperty('sourceConnectionId');
    });
  });

  it.each([
    ['one space', '/returns', false],
    ['one space the address asks for', '/returns?salesSpaceId=s1', true],
    ['a space that is gone', '/returns?salesSpaceId=gone', true],
  ])('should offer the space filter with %s: %s -> %s', async (_, route, shown) => {
    setup(undefined, route, [{ id: 's1', name: 'Kwiaciarnia', isDefault: false }]);
    await userEvent.click(await screen.findByRole('button', { name: /^Filters|Filters/ }));
    await screen.findByRole('combobox', { name: COPY.channelLabel });
    expect(screen.queryByRole('combobox', { name: COPY.salesSpaceLabel }) !== null).toBe(shown);
    if (route.endsWith('gone')) {
      expect(screen.getAllByText(COPY.unknownSalesSpace).length).toBeGreaterThan(0);
    }
  });

  it('should send the search to the server', async () => {
    const { list } = setup();
    await userEvent.type(
      await screen.findByRole('searchbox', { name: COPY.searchLabel }),
      'Kowalska'
    );
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'Kowalska' }),
        expect.anything()
      )
    );
  });

  it('should refund the ticked returns only after the operator confirms when the bulk refund is clicked', async () => {
    const { confirmRefund } = setup();
    await userEvent.click(
      await screen.findByRole('checkbox', {
        name: interpolate(COPY.selectRow, { id: 'A-4471-Z1' }),
      })
    );
    await userEvent.click(
      screen.getByRole('button', { name: interpolate(COPY.bulk.refund, { n: 1 }) })
    );
    const dialog = await screen.findByRole('dialog', { name: COPY.bulk.confirm.title });
    expect(confirmRefund).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Anna Kowalska/)).toBeInTheDocument();
    expect(within(dialog).getByText(COPY.bulk.confirm.noCorrections)).toBeInTheDocument();
    expect(
      within(dialog).getByText(interpolate(COPY.bulk.confirm.recordOnly, { channel: 'Allegro' }))
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: COPY.bulk.confirm.submit }));
    await waitFor(() =>
      expect(confirmRefund).toHaveBeenCalledWith('ol_return_1', {
        amount: '178.32',
        currency: 'PLN',
        reason: 'withdrawal',
      })
    );
  });

  it('should count only the owed rows on the button when a ticked row has nothing to refund', async () => {
    const owedSummary = row().summary ?? null;
    if (owedSummary === null) throw new Error('fixture has a summary');
    setup([
      row(),
      row({
        id: 'ol_return_2',
        externalReturnId: 'R-2',
        summary: { ...owedSummary, number: 'B-2', amount: null },
      }),
    ]);
    await userEvent.click(
      await screen.findByRole('checkbox', {
        name: interpolate(COPY.selectRow, { id: 'A-4471-Z1' }),
      })
    );
    await userEvent.click(
      screen.getByRole('checkbox', { name: interpolate(COPY.selectRow, { id: 'B-2' }) })
    );
    expect(
      await screen.findByRole('button', { name: interpolate(COPY.bulk.refund, { n: 1 }) })
    ).toBeInTheDocument();
  });

  it('should say why a refund failed when the server refuses one', async () => {
    const { confirmRefund } = setup();
    confirmRefund.mockRejectedValueOnce(new Error('over the order ceiling'));
    await userEvent.click(
      await screen.findByRole('checkbox', {
        name: interpolate(COPY.selectRow, { id: 'A-4471-Z1' }),
      })
    );
    await userEvent.click(
      screen.getByRole('button', { name: interpolate(COPY.bulk.refund, { n: 1 }) })
    );
    await userEvent.click(await screen.findByRole('button', { name: COPY.bulk.confirm.submit }));
    const prefix = interpolate(COPY.bulk.failed, { number: 'A-4471-Z1', message: '' }).trim();
    expect(await screen.findByText((text) => text.includes(prefix))).toBeInTheDocument();
  });

  it('should say there is nothing to do on an empty to-do tab', async () => {
    setup([]);
    expect(await screen.findByText(COPY.emptyByTab.todo)).toBeInTheDocument();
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
