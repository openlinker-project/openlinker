import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import { makeReturnDetail, makeReturnLine, FIXTURE_LINE_ID } from '../../testing/return-detail.fixtures';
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

function render(props: Partial<Parameters<typeof ReturnDetailView>[0]> = {}, apiClient = createMockApiClient()): void {
  renderWithProviders(
    <ReturnDetailView
      detail={makeReturnDetail({ orderCurrency: 'PLN' })}
      view={view(10)}
      proposal={null}
      order={{ number: '4471', total: 60, refunded: 0, currency: 'PLN', itemCount: 5, shipping: 9.99, company: null }}
      correction={null}
      refundsThroughChannel
      canWrite
      onOpenDetails={vi.fn()}
      onDecline={vi.fn()}
      onApprove={vi.fn()}
      onOtherResolution={vi.fn()}
      {...props}
    />,
    { apiClient },
  );
}

afterEach(cleanup);

describe('ReturnDetailView (#4624)', () => {
  it('should open the refusal naming the return, its channel and the amount to refund', async () => {
    const onDecline = vi.fn();
    render({ onDecline, detail: makeReturnDetail({ orderCurrency: 'PLN', declineAvailability: { supported: true, reason: null } }) });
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
    const labels = within(steps).getAllByRole('listitem').map((li) => li.querySelector('b')?.textContent);
    expect(labels).toEqual([copy.steps.opened, copy.steps.parcel, copy.steps.money, copy.steps.correction]);
    expect(within(steps).getAllByRole('listitem')[2]).toHaveAttribute('aria-current', 'step');
  });

  it('should say the operator sends the money when the channel takes no refund from OpenLinker', () => {
    render({ refundsThroughChannel: false });
    expect(screen.getByText(/Send the buyer .*59[.,]99.* yourself/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark .*59[.,]99.* as refunded/ })).toBeEnabled();
  });

  it('should show what is left on the order and hold the refund when it would go past the order total', () => {
    render({ order: { number: '4471', total: 60, refunded: 51, currency: 'PLN', itemCount: 5, shipping: 9.99, company: null } });
    expect(screen.getByText(/9[.,]00 is left/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Allegro/ })).toBeDisabled();
  });

  it('should show the reason and the message sent with a refusal', () => {
    render({
      detail: makeReturnDetail({
        declinedAt: '2026-12-22T10:35:14.000Z',
        decline: { reasonCode: 'REFUND_REJECTED', reason: 'damaged', comment: 'Kubek wrócił pęknięty.' },
      }),
    });
    expect(screen.getByText(new RegExp(getMessages('returns').detail.decline.reasons.damaged))).toBeInTheDocument();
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
    expect(await screen.findByText(/nie jest poprawnym UUID/)).toBeInTheDocument();
    expect(screen.queryByText(copy.settle.done)).toBeNull();
  });

  it('should flag a company buyer, who has no right to return without a reason', () => {
    render({ order: { number: '1', total: 1, refunded: null, currency: 'PLN', itemCount: 1, shipping: 0, company: { name: 'Meblex', taxId: '525' } } });
    expect(screen.getByText(/Meblex/)).toBeInTheDocument();
  });

  it('should wait for the parcel before offering a refund', () => {
    render({ detail: makeReturnDetail({ lines: [makeReturnLine({ quantityReceived: 0, receivedAt: null, custodyState: 'in_transit' })] }) });
    expect(screen.getByText(copy.awaiting.title)).toBeInTheDocument();
    expect(screen.queryByText(copy.settle.title)).toBeNull();
  });
});
