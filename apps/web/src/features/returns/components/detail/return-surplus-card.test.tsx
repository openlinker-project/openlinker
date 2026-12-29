import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import {
  makeReturnDetail,
  makeReturnLine,
  FIXTURE_LINE_ID,
} from '../../testing/return-detail.fixtures';
import { findSurplus, ReturnSurplusCard } from './return-surplus-card';

const copy = getMessages('returns').surplus;

function view(reason: string | null, setAside: number, restocked = 2): ReturnReceiveView {
  return {
    returnId: 'ol_return_1',
    displayNumber: 'E-2291-Z1',
    channelName: 'Erli',
    platformType: 'erli',
    buyerName: 'Kamil Wrona',
    buyerComment: null,
    reasonLabel: null,
    kind: 'return',
    openedAt: '2026-12-11T09:00:00.000Z',
    waybill: null,
    lines: [
      {
        id: FIXTURE_LINE_ID,
        name: 'Kubek',
        sku: 'K-1',
        ean: null,
        imageUrl: null,
        quantityOrdered: 10,
        unitPriceGross: 14.99,
        quantityAdvised: 3,
        quantityReceived: 3,
        quantityRestocked: restocked,
        quantityScrapped: 0,
        quantitySetAside: setAside,
        condition: 'new',
        setAsideReason: reason,
        custodyState: 'received',
        serialNumbers: [],
        restockTo: null,
        sourceRestocksOnReturn: false,
        components: [],
      },
    ],
  };
}

const detail = makeReturnDetail({
  lines: [makeReturnLine({ quantityReceived: 3, receivedAt: '2026-12-16T09:00:00.000Z' })],
});

afterEach(cleanup);

describe('findSurplus (#4624)', () => {
  it('should find units parked for a decision, net of what was disposed', () => {
    expect(findSurplus(view('hold', 1), detail)).toMatchObject({
      held: 1,
      advised: 2,
      received: 3,
      reason: 'hold',
    });
  });

  it('should find nothing once the parked unit was counted in, or when the park was a repair', () => {
    expect(findSurplus(view('hold', 1, 3), detail)).toBeNull();
    expect(findSurplus(view('repair', 1), detail)).toBeNull();
  });
});

describe('ReturnSurplusCard (#4624)', () => {
  function setup(reason: 'hold' | 'send_back'): {
    dispose: ReturnType<typeof vi.fn>;
    setAside: ReturnType<typeof vi.fn>;
  } {
    const dispose = vi.fn().mockResolvedValue(null);
    const setAside = vi.fn().mockResolvedValue(undefined);
    const surplus = findSurplus(view(reason, 1), detail);
    if (!surplus) throw new Error('no surplus');
    renderWithProviders(
      <ReturnSurplusCard
        detail={detail}
        surplus={surplus}
        channel="Erli"
        orderNumber="E-2291"
        shipTo={null}
        currency="PLN"
        canWrite
      />,
      { apiClient: createMockApiClient({ returnReceive: { dispose, setAside } }) }
    );
    return { dispose, setAside };
  }

  it('should count the surplus into the return by putting it on stock', async () => {
    const { dispose } = setup('hold');
    await userEvent.click(screen.getByText(copy.add));
    await userEvent.click(screen.getByRole('button', { name: copy.addAction }));
    await waitFor(() => {
      expect(dispose).toHaveBeenCalledWith(detail.id, FIXTURE_LINE_ID, {
        quantity: 1,
        disposition: 'restock',
      });
    });
  });

  it('should mark the surplus for sending back, and offer to take that back', async () => {
    const { setAside } = setup('hold');
    await userEvent.click(screen.getByText(copy.back));
    await userEvent.click(screen.getByRole('button', { name: copy.backAction }));
    await waitFor(() => {
      expect(setAside).toHaveBeenCalledWith(detail.id, FIXTURE_LINE_ID, {
        quantity: 1,
        reason: 'send_back',
        relabel: true,
      });
    });
  });

  it('should let a sent-back surplus return to the decision', async () => {
    const { setAside } = setup('send_back');
    expect(screen.getByRole('heading', { name: copy.backTitle })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.change }));
    await waitFor(() => {
      expect(setAside).toHaveBeenCalledWith(detail.id, FIXTURE_LINE_ID, {
        quantity: 1,
        reason: 'hold',
        relabel: true,
      });
    });
  });
});
