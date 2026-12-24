/**
 * RecordReturnDialog (#3084, rebuilt for #4624 E5): find the order, tick what
 * comes back, say how it comes back - and each "how" does what it says.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RecordReturnDialog } from './record-return-dialog';
import { getMessages } from '../../../shared/i18n';
import { ApiError } from '../../../shared/api/api-error';
import type { OrderRecord } from '../../orders';
import {
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';

const COPY = getMessages('returns').recordReturnDialog;

const ADDRESS = {
  firstName: 'Piotr',
  lastName: 'Zieliński',
  address1: 'Długa 1',
  city: 'Kraków',
  postalCode: '31-147',
  country: 'PL',
};

function order(): OrderRecord {
  return {
    internalOrderId: 'ol_order_1',
    customerId: null,
    sourceConnectionId: 'conn_1',
    sourceEventId: null,
    orderSnapshot: {
      orderNumber: '1088',
      placedAt: '2026-12-05T10:00:00.000Z',
      shippingAddress: ADDRESS,
      totals: { currency: 'PLN', subtotal: 513.99, total: 513.99, tax: 0, shipping: 0 },
      items: [
        { id: 'i1', sku: 'JACKET-L', name: 'Kurtka zimowa', quantity: 1, price: 459 },
        { id: 'i2', sku: 'CAP', name: 'Czapka', quantity: 1, price: 54.99 },
      ],
    },
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    createdAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
  } as unknown as OrderRecord;
}

function setup(options: { inpost?: boolean; record?: ReturnType<typeof vi.fn> } = {}) {
  const apiClient = createMockApiClient();
  apiClient.orders.listRows = vi
    .fn()
    .mockResolvedValue({
      items: [order()],
      limit: 6,
      offset: 0,
    }) as unknown as typeof apiClient.orders.listRows;
  apiClient.connections.list = vi
    .fn()
    .mockResolvedValue([
      { ...sampleConnection, id: 'conn_1', name: 'Shoper' },
      ...(options.inpost
        ? [
            {
              ...sampleConnection,
              id: 'inpost_1',
              name: 'InPost',
              platformType: 'inpost',
              enabledCapabilities: ['ShippingProviderManager'],
            },
          ]
        : []),
    ]) as unknown as typeof apiClient.connections.list;
  const record =
    options.record ??
    vi
      .fn()
      .mockResolvedValue({
        returnId: 'ol_return_1',
        internalOrderId: 'ol_order_1',
        origin: 'operator_authored',
        openedAt: '',
      });
  apiClient.returns.record = record as unknown as typeof apiClient.returns.record;
  apiClient.returns.issueReturnLabel = vi
    .fn()
    .mockResolvedValue({ shipmentId: 's1', status: 'generated', trackingNumber: null });
  apiClient.returns.get = vi
    .fn()
    .mockResolvedValue({ lines: [{ id: 'l1' }] }) as unknown as typeof apiClient.returns.get;
  apiClient.returns.markLineNotReturned = vi
    .fn()
    .mockResolvedValue({}) as unknown as typeof apiClient.returns.markLineNotReturned;
  const onRecorded = vi.fn();
  renderWithProviders(<RecordReturnDialog open onOpenChange={vi.fn()} onRecorded={onRecorded} />, {
    apiClient,
  });
  return { apiClient, record, onRecorded };
}

async function findOrder(): Promise<void> {
  await userEvent.type(screen.getByRole('textbox', { name: COPY.searchLabel }), '1088');
  await userEvent.click(await screen.findByRole('button', { name: COPY.pickOrder }));
}

describe('RecordReturnDialog', () => {
  it('should record only the ticked lines, against the order and its own channel', async () => {
    const { record, onRecorded } = setup();
    await findOrder();
    await userEvent.click(screen.getByRole('checkbox', { name: /Kurtka zimowa/ }));
    await userEvent.click(screen.getByRole('radio', { name: COPY.howSelf }));
    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));

    await waitFor(() => expect(onRecorded).toHaveBeenCalledWith('ol_return_1'));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'ol_order_1',
        sourceConnectionId: 'conn_1',
        lines: [
          expect.objectContaining({ sku: 'JACKET-L', reason: 'withdrawal', quantityAdvised: 1 }),
        ],
      })
    );
  });

  it('should not create anything until a line is ticked', async () => {
    setup();
    await findOrder();
    expect(screen.getByRole('button', { name: COPY.confirm })).toBeDisabled();
  });

  it('should buy an InPost return label to the shop locker when the buyer gets a code', async () => {
    const { apiClient } = setup({ inpost: true });
    await findOrder();
    await userEvent.click(screen.getByRole('checkbox', { name: /Czapka/ }));
    await userEvent.clear(screen.getByRole('textbox', { name: COPY.lockerLabel }));
    await userEvent.type(screen.getByRole('textbox', { name: COPY.lockerLabel }), 'WAW01M');
    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));

    await waitFor(() =>
      expect(apiClient.returns.issueReturnLabel).toHaveBeenCalledWith('ol_return_1', {
        connectionId: 'inpost_1',
        receivingPointId: 'WAW01M',
        template: 'small',
      })
    );
  });

  it('should mark every line not returned when the goods need not come back', async () => {
    const { apiClient } = setup();
    await findOrder();
    await userEvent.click(screen.getByRole('checkbox', { name: /Czapka/ }));
    await userEvent.click(screen.getByRole('radio', { name: COPY.howNone }));
    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));

    await waitFor(() =>
      expect(apiClient.returns.markLineNotReturned).toHaveBeenCalledWith('ol_return_1', 'l1', {})
    );
  });

  it('should record a complaint as a complaint', async () => {
    const { record } = setup();
    await findOrder();
    await userEvent.click(screen.getByRole('radio', { name: COPY.kindComplaint }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Kurtka zimowa/ }));
    await userEvent.click(screen.getByRole('radio', { name: COPY.howSelf }));
    await userEvent.click(screen.getByRole('button', { name: COPY.confirmComplaint }));

    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'complaint' }))
    );
  });

  it('should offer to record more than was sold after the server refuses it', async () => {
    const refused = new ApiError('over', 409, { reason: 'over-returned' });
    const record = vi
      .fn()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({
        returnId: 'ol_return_1',
        internalOrderId: 'ol_order_1',
        origin: 'operator_authored',
        openedAt: '',
      });
    setup({ record });
    await findOrder();
    await userEvent.click(screen.getByRole('checkbox', { name: /Kurtka zimowa/ }));
    await userEvent.click(screen.getByRole('radio', { name: COPY.howSelf }));
    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));
    await userEvent.click(await screen.findByRole('button', { name: COPY.overReturnedConfirm }));

    await waitFor(() =>
      expect(record).toHaveBeenLastCalledWith(
        expect.objectContaining({ acknowledgeOverReturn: true })
      )
    );
  });

  it('should say someone else is recording and let the operator retry when the server answers contended', async () => {
    const record = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('contended', 409, { reason: 'contended' }))
      .mockResolvedValueOnce({
        returnId: 'ol_return_1',
        internalOrderId: 'ol_order_1',
        origin: 'operator_authored',
        openedAt: '',
      });
    const { onRecorded } = setup({ record });
    await findOrder();
    await userEvent.click(screen.getByRole('checkbox', { name: /Kurtka zimowa/ }));
    await userEvent.click(screen.getByRole('radio', { name: COPY.howSelf }));
    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));

    expect(await screen.findByText(COPY.contended)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: COPY.overReturnedConfirm })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: COPY.confirm }));
    await waitFor(() => expect(onRecorded).toHaveBeenCalled());
  });
});
