import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import {
  makeReturnDetail,
  makeReturnLine,
  FIXTURE_LINE_ID,
} from '../../testing/return-detail.fixtures';
import { ReturnDetailView } from './return-detail-view';

const copy = getMessages('returns').page2;

function view(unitPriceGross: number | null): ReturnReceiveView {
  return {
    returnId: 'ol_return_1',
    displayNumber: 'A-4471-Z1',
    channelName: 'Allegro',
    platformType: 'allegro',
    buyerName: 'Anna Kowalska',
    buyerComment: 'Za mała',
    reasonLabel: 'Rozmiar nie pasuje',
    kind: 'return',
    openedAt: '2026-12-10T10:00:00.000Z',
    waybill: null,
    lines: [
      {
        id: FIXTURE_LINE_ID,
        name: 'Koszulka',
        sku: 'K-1',
        ean: null,
        imageUrl: null,
        quantityOrdered: 5,
        unitPriceGross,
        quantityAdvised: 5,
        quantityReceived: 5,
        quantityRestocked: 0,
        quantityScrapped: 0,
        quantitySetAside: 0,
        condition: null,
        setAsideReason: null,
        custodyState: 'received',
        serialNumbers: [],
        restockTo: null,
        sourceRestocksOnReturn: false,
        components: [],
      },
    ],
  };
}

function render(
  props: Partial<Parameters<typeof ReturnDetailView>[0]> = {},
  apiClient = createMockApiClient()
): void {
  renderWithProviders(
    <ReturnDetailView
      detail={makeReturnDetail({ orderCurrency: 'PLN' })}
      view={view(10)}
      proposal={null}
      order={{
        number: '4471',
        total: 60,
        refunded: 0,
        currency: 'PLN',
        itemCount: 5,
        shipping: 9.99,
        company: null,
      }}
      correction={null}
      refundsThroughChannel
      canWrite
      onOpenDetails={vi.fn()}
      onDecline={vi.fn()}
      onApprove={vi.fn()}
      onOtherResolution={vi.fn()}
      {...props}
    />,
    { apiClient }
  );
}

afterEach(cleanup);

describe('ReturnDetailView (#4624)', () => {
  it('should open the refusal naming the return, its channel and the amount to refund', async () => {
    const onDecline = vi.fn();
    render({
      onDecline,
      detail: makeReturnDetail({
        orderCurrency: 'PLN',
        declineAvailability: { supported: true, reason: null },
      }),
    });
    await userEvent.click(screen.getByRole('button', { name: copy.settle.refuse }));
    expect(onDecline).toHaveBeenCalledWith(expect.stringMatching(/A-4471-Z1, Allegro, .*59[.,]99/));
  });

  it('should total the received units and the delivery, and drop delivery when switched off', async () => {
    render();
    const total = screen.getByText(copy.settle.total).closest('.rv-total') as HTMLElement;
    expect(total).toHaveTextContent(/59[.,]99/);
    await userEvent.click(screen.getByRole('switch', { name: copy.settle.shipping }));
    expect(total).toHaveTextContent(/50[.,]00/);
  });

  it('should refuse to total a line with no price rather than guess one', () => {
    render({ view: view(null) });
    const total = screen.getByText(copy.settle.total).closest('.rv-total') as HTMLElement;
    expect(within(total).getByText(copy.settle.noPrice)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Allegro/ })).toBeDisabled();
  });

  it('should list the steps in order with the refund as the current one', () => {
    render();
    const steps = screen.getByRole('list', { name: copy.steps.title });
    const labels = within(steps)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('b')?.textContent);
    expect(labels).toEqual([
      copy.steps.opened,
      copy.steps.parcel,
      copy.steps.money,
      copy.steps.correction,
    ]);
    expect(within(steps).getAllByRole('listitem')[2]).toHaveAttribute('aria-current', 'step');
  });

  it('should say the operator sends the money when the channel takes no refund from OpenLinker', () => {
    render({ refundsThroughChannel: false });
    expect(screen.getByText(/Send the buyer .*59[.,]99.* yourself/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark .*59[.,]99.* as refunded/ })).toBeEnabled();
  });

  it('should show what is left on the order and hold the refund when it would go past the order total', () => {
    render({
      order: {
        number: '4471',
        total: 60,
        refunded: 51,
        currency: 'PLN',
        itemCount: 5,
        shipping: 9.99,
        company: null,
      },
    });
    expect(screen.getByText(/9[.,]00 is left/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Allegro/ })).toBeDisabled();
  });

  it('should show the reason and the message sent with a refusal', () => {
    render({
      detail: makeReturnDetail({
        declinedAt: '2026-12-22T10:35:14.000Z',
        decline: {
          reasonCode: 'REFUND_REJECTED',
          reason: 'damaged',
          comment: 'Kubek wrócił pęknięty.',
        },
      }),
    });
    expect(
      screen.getByText(new RegExp(getMessages('returns').detail.decline.reasons.damaged))
    ).toBeInTheDocument();
    expect(screen.getByText('Kubek wrócił pęknięty.')).toBeInTheDocument();
  });

  it('should report a refund the channel refused as refused, with its words, never as saved', async () => {
    const confirmRefund = vi.fn().mockResolvedValue({
      moneyState: 'denied',
      claimedLineIds: [],
      moneyMoved: false,
      refundRecordWritten: false,
      refundRecordId: null,
      providerMessage: 'nie jest poprawnym UUID',
    });
    render({}, createMockApiClient({ returns: { confirmRefund } }));
    await userEvent.click(screen.getByRole('button', { name: /Allegro/ }));
    // The toast and its screen reader announcement can both hold the text.
    expect((await screen.findAllByText(/nie jest poprawnym UUID/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(copy.settle.done)).toBeNull();
  });

  it('should flag a company buyer, who has no right to return without a reason', () => {
    render({
      order: {
        number: '1',
        total: 1,
        refunded: null,
        currency: 'PLN',
        itemCount: 1,
        shipping: 0,
        company: { name: 'Meblex', taxId: '525' },
      },
    });
    expect(screen.getByText(/Meblex/)).toBeInTheDocument();
  });

  it('should record the order the operator found when an exchange is in doubt', async () => {
    const resolveExchange = vi.fn().mockResolvedValue({ externalOrderId: 'PS-88' });
    const exchange = {
      connectionId: 'ps',
      externalOrderId: null,
      requestedAt: '2026-12-20T10:00:00.000Z',
      createdAt: null,
    };
    render(
      { detail: makeReturnDetail({ orderCurrency: 'PLN', exchange }) },
      createMockApiClient({ returns: { resolveExchange } })
    );
    const notice = screen.getByRole('region', { name: copy.exchangeDoubt.title });
    await userEvent.type(
      within(notice).getByRole('textbox', { name: copy.exchangeDoubt.orderLabel }),
      'PS-88'
    );
    await userEvent.click(within(notice).getByRole('button', { name: copy.exchangeDoubt.record }));
    expect(resolveExchange).toHaveBeenCalledWith('ol_return_1', { externalOrderId: 'PS-88' });
  });

  it('should give the exchange back only after the operator confirms no order was made', async () => {
    const resolveExchange = vi.fn().mockResolvedValue({ externalOrderId: null });
    const exchange = {
      connectionId: 'ps',
      externalOrderId: null,
      requestedAt: '2026-12-20T10:00:00.000Z',
      createdAt: null,
    };
    render(
      { detail: makeReturnDetail({ orderCurrency: 'PLN', exchange }) },
      createMockApiClient({ returns: { resolveExchange } })
    );
    await userEvent.click(screen.getByRole('button', { name: copy.exchangeDoubt.notCreated }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(copy.exchangeDoubt.releaseBody)).toBeInTheDocument();
    expect(resolveExchange).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole('button', { name: copy.exchangeDoubt.releaseConfirm })
    );
    expect(resolveExchange).toHaveBeenCalledWith('ol_return_1', { notCreated: true });
  });

  it('should not give the exchange back when the operator cancels the confirm', async () => {
    const resolveExchange = vi.fn();
    const exchange = {
      connectionId: 'ps',
      externalOrderId: null,
      requestedAt: '2026-12-20T10:00:00.000Z',
      createdAt: null,
    };
    render(
      { detail: makeReturnDetail({ orderCurrency: 'PLN', exchange }) },
      createMockApiClient({ returns: { resolveExchange } })
    );
    await userEvent.click(screen.getByRole('button', { name: copy.exchangeDoubt.notCreated }));
    await userEvent.keyboard('{Escape}');
    expect(resolveExchange).not.toHaveBeenCalled();
  });

  it('should not offer "not created" while the shop may still be creating the order', () => {
    const exchange = {
      connectionId: 'ps',
      externalOrderId: null,
      requestedAt: new Date(Date.now() - 60_000).toISOString(),
      createdAt: null,
    };
    render({ detail: makeReturnDetail({ orderCurrency: 'PLN', exchange }) });
    const notice = screen.getByRole('region', { name: copy.exchangeDoubt.title });
    expect(within(notice).queryByRole('button', { name: copy.exchangeDoubt.notCreated })).toBeNull();
    expect(within(notice).getByRole('button', { name: copy.exchangeDoubt.record })).toBeInTheDocument();
  });

  it('should warn about a refund recorded before an OpenLinker-recorded return', async () => {
    const listRefunds = vi.fn().mockResolvedValue([
      {
        id: 'r1',
        internalOrderId: 'ol_order_1',
        amount: '20.00',
        currency: 'PLN',
        reason: 'other',
        note: null,
        recordedAt: '2025-12-30T10:00:00.000Z',
        createdAt: '2025-12-30T10:00:00.000Z',
      },
      {
        id: 'r2',
        internalOrderId: 'ol_order_1',
        amount: '5.00',
        currency: 'PLN',
        reason: 'other',
        note: null,
        recordedAt: '2026-02-01T10:00:00.000Z',
        createdAt: '2026-02-01T10:00:00.000Z',
      },
    ]);
    render(
      { detail: makeReturnDetail({ orderCurrency: 'PLN', origin: 'operator_authored' }) },
      createMockApiClient({ orders: { listRefunds } })
    );
    expect(listRefunds).toHaveBeenCalledWith('ol_order_1');
    // Only the refund from before the return was recorded (2026-01-01) counts.
    expect(await screen.findByText(/PLN 20\.00/, { selector: '.rv-flag' })).toBeInTheDocument();
  });

  it('should not read order refunds for a return the channel reported', () => {
    const listRefunds = vi.fn().mockResolvedValue([]);
    render(
      { detail: makeReturnDetail({ orderCurrency: 'PLN' }) },
      createMockApiClient({ orders: { listRefunds } })
    );
    expect(listRefunds).not.toHaveBeenCalled();
  });

  it('should not show the in-doubt notice when the exchange order is recorded', () => {
    const exchange = {
      connectionId: 'ps',
      externalOrderId: 'PS-77',
      requestedAt: '2026-12-20T10:00:00.000Z',
      createdAt: '2026-12-20T10:00:01.000Z',
    };
    render({ detail: makeReturnDetail({ orderCurrency: 'PLN', exchange }) });
    expect(screen.queryByText(copy.exchangeDoubt.title)).toBeNull();
  });

  it('should wait for the parcel before offering a refund', () => {
    render({
      detail: makeReturnDetail({
        lines: [
          makeReturnLine({ quantityReceived: 0, receivedAt: null, custodyState: 'in_transit' }),
        ],
      }),
    });
    expect(screen.getByText(copy.awaiting.title)).toBeInTheDocument();
    expect(screen.queryByText(copy.settle.title)).toBeNull();
  });
});
