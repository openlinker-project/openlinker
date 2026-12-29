/**
 * ReturnReceiveScreen (#4624 E3): a closed parcel's writes wait for the undo
 * window, but leaving the page must not drop them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ApiError } from '../../../../shared/api/api-error';
import type { ReturnReceiveApi, ReturnReceiveView } from '../../api/return-receive.api';
import { RECEIVE_UNDO_MS, ReturnReceiveScreen } from './return-receive-screen';

const copy = getMessages('return-receive');

const view: ReturnReceiveView = {
  returnId: 'ol_return_1',
  displayNumber: 'R-1',
  channelName: 'Allegro',
  platformType: 'allegro',
  buyerName: 'Anna Kowalska',
  buyerComment: null,
  reasonLabel: null,
  kind: 'return',
  openedAt: null,
  waybill: null,
  lines: [
    {
      id: 'line_1',
      name: 'Koszulka',
      sku: 'TEE-M',
      ean: null,
      imageUrl: null,
      quantityOrdered: 1,
      unitPriceGross: 49,
      quantityAdvised: 1,
      quantityReceived: 0,
      quantityRestocked: 0,
      quantityScrapped: 0,
      quantitySetAside: 0,
      condition: null,
      setAsideReason: null,
      custodyState: 'awaiting',
      serialNumbers: [],
      restockTo: null,
      sourceRestocksOnReturn: false,
      components: [],
    },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function closeParcel(): Promise<{ receive: ReturnType<typeof vi.fn> }> {
  const receive = vi.fn().mockResolvedValue(undefined);
  const dispose = vi.fn().mockResolvedValue(null);
  const apiClient = createMockApiClient({
    returnReceive: {
      queue: vi.fn().mockResolvedValue([view]),
      view: vi.fn().mockResolvedValue(view),
      receive,
      dispose,
    },
  });
  renderWithProviders(<ReturnReceiveScreen />, {
    apiClient,
    route: '/returns/receive?return=ol_return_1',
  });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.click(await screen.findByRole('radio', { name: copy.conditions.new }));
  // The unit's own button; the box aside carries a second "close" with the same name.
  await user.click(screen.getAllByRole('button', { name: copy.inspect.close })[0]);
  await user.click(await screen.findByRole('button', { name: copy.summary.close }));
  return { receive };
}

describe('ReturnReceiveScreen', () => {
  it('should hold the writes until the undo window ends when a parcel is closed', async () => {
    const { receive } = await closeParcel();
    expect(receive).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIVE_UNDO_MS);
    });
    expect(receive).toHaveBeenCalledWith(
      'ol_return_1',
      'line_1',
      expect.objectContaining({ quantity: 1 })
    );
  });

  it('should write the pending close at once when the page is hidden', async () => {
    const { receive } = await closeParcel();
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it('should write the pending close at once when the page goes away', async () => {
    const { receive } = await closeParcel();
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(receive).toHaveBeenCalledTimes(1);
    // The timer must not write the same close a second time.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIVE_UNDO_MS);
    });
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it('should ask before unloading when a close is still waiting', async () => {
    await closeParcel();
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  describe('refusals of the add-line and advise-extra writes (#4624)', () => {
    const refused = (reason: string): ApiError =>
      new ApiError('Cannot record the return', reason === 'unknown-order-line' ? 400 : 409, {
        code: 'RETURN_RECORD_REFUSED',
        reason,
      });

    async function addProduct(
      addLine: ReturnReceiveApi['addLine']
    ): Promise<ReturnType<typeof userEvent.setup>> {
      const apiClient = createMockApiClient({
        returnReceive: {
          queue: vi.fn().mockResolvedValue([view]),
          view: vi.fn().mockResolvedValue(view),
          addLine,
        },
      });
      renderWithProviders(<ReturnReceiveScreen />, {
        apiClient,
        route: '/returns/receive?return=ol_return_1',
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole('button', { name: copy.box.add }));
      await user.type(screen.getByRole('textbox', { name: copy.box.addHint }), 'Czapka');
      await user.click(screen.getByRole('button', { name: copy.box.addSubmit }));
      return user;
    }

    it('should offer to add the product anyway, with the acknowledgement, when it would be over-returned', async () => {
      const addLine = vi
        .fn<ReturnReceiveApi['addLine']>()
        .mockRejectedValueOnce(refused('over-returned'))
        .mockResolvedValue('line-new');
      const user = await addProduct(addLine);

      expect(await screen.findByText(copy.box.addOverReturned)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: copy.closed.overReturnedConfirm }));

      expect(addLine).toHaveBeenLastCalledWith('ol_return_1', {
        quantity: 1,
        name: 'Czapka',
        acknowledgeOverReturn: true,
      });
    });

    it('should offer a plain retry when another write held the order', async () => {
      const addLine = vi
        .fn<ReturnReceiveApi['addLine']>()
        .mockRejectedValueOnce(refused('contended'))
        .mockResolvedValue('line-new');
      const user = await addProduct(addLine);

      expect(await screen.findByText(copy.box.addContended)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: copy.closed.retry }));

      expect(addLine).toHaveBeenCalledTimes(2);
      expect(addLine).toHaveBeenLastCalledWith('ol_return_1', { quantity: 1, name: 'Czapka' });
    });

    it('should name an order line that is not on the order when the server refuses it', async () => {
      await addProduct(
        vi.fn<ReturnReceiveApi['addLine']>().mockRejectedValue(refused('unknown-order-line'))
      );

      expect(await screen.findByText(copy.box.addUnknownOrderLine)).toBeInTheDocument();
    });

    it('should resume a refused close at the refused write, acknowledged, when the operator confirms', async () => {
      const twoAdvised: ReturnReceiveView = {
        ...view,
        lines: [{ ...view.lines[0], quantityOrdered: 2, quantityAdvised: 2 }],
      };
      const adviseExtra = vi
        .fn()
        .mockRejectedValueOnce(refused('over-returned'))
        .mockResolvedValue(undefined);
      const receive = vi.fn().mockResolvedValue(undefined);
      const apiClient = createMockApiClient({
        returnReceive: {
          queue: vi.fn().mockResolvedValue([twoAdvised]),
          view: vi.fn().mockResolvedValue(twoAdvised),
          adviseExtra,
          receive,
        },
      });
      renderWithProviders(<ReturnReceiveScreen />, {
        apiClient,
        route: '/returns/receive?return=ol_return_1',
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole('button', { name: copy.inspect.more }));
      await user.click(screen.getByRole('radio', { name: new RegExp(copy.surplus.add.label) }));
      await user.click(screen.getByRole('radio', { name: copy.conditions.new }));
      await user.click(screen.getAllByRole('button', { name: copy.inspect.close })[0]);
      await user.click(await screen.findByRole('button', { name: copy.summary.close }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RECEIVE_UNDO_MS);
      });

      expect(adviseExtra).toHaveBeenCalledTimes(1);
      expect(receive).not.toHaveBeenCalled();
      await user.click(
        await screen.findByRole('button', { name: copy.closed.overReturnedConfirm })
      );

      expect(adviseExtra).toHaveBeenLastCalledWith('ol_return_1', 'line_1', {
        quantity: 1,
        acknowledgeOverReturn: true,
      });
      expect(receive).toHaveBeenCalledTimes(1);
    });
  });
});
