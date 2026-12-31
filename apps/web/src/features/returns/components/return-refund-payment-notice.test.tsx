/**
 * Return refund payment notice (#4695)
 *
 * @module apps/web/src/features/returns/components
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { ReturnRefundPayment } from '../api/return-refund-payment.api';
import type { ReturnDetail } from '../api/returns.types';
import { ReturnRefundPaymentNotice } from './return-refund-payment-notice';

const DECLINED: ReturnRefundPayment = {
  status: 'declined',
  retry: 'available',
  providerRefundId: 'refund-1',
  changedAt: '2026-12-30T10:00:00.000Z',
  declineReason: 'MERCHANT_INSUFFICIENT_BALANCE',
};

function setup(
  payment: Partial<ReturnRefundPayment> | Error,
  options: { moneyState?: string; supported?: boolean; canWrite?: boolean } = {},
): { read: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn> } {
  const read = vi.fn();
  if (payment instanceof Error) read.mockRejectedValue(payment);
  else read.mockResolvedValue({ ...DECLINED, ...payment });
  const retry = vi.fn().mockResolvedValue({ ...DECLINED, retry: 'sent' });
  const apiClient = createMockApiClient({
    returnRefundPayment: { getRefundPayment: read, retryRefundPayment: retry },
  });
  renderWithProviders(
    <ReturnRefundPaymentNotice
      channel="InPost Buy"
      canWrite={options.canWrite ?? true}
      detail={
        {
          id: 'ol_return_1',
          refundPaymentSupported: options.supported ?? true,
          lines: [{ id: 'a', moneyState: options.moneyState ?? 'triggered' }],
        } as unknown as ReturnDetail
      }
    />,
    { apiClient },
  );
  return { read, retry };
}

afterEach(cleanup);

describe('ReturnRefundPaymentNotice', () => {
  it('should say why a payment was declined and send it again only after a confirmation', async () => {
    const { retry } = setup({});
    expect(await screen.findByText(/InPost Buy declined the payment/)).toBeInTheDocument();
    expect(screen.getByText(/not enough money on your balance/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try the payment again' }));
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
    expect(within(dialog).getByText(/This is real money/)).toBeInTheDocument();
    expect(retry).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Send the payment again' }));
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    expect(retry).toHaveBeenCalledWith('ol_return_1');
  });

  it('should show the reason when nothing was sent', async () => {
    const { retry } = setup({});
    retry.mockRejectedValue(
      new ApiError('conflict', 409, {
        code: 'RETURN_REFUND_PAYMENT_RETRY_REFUSED',
        params: { reason: 'already-sent' },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Try the payment again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send the payment again' }));
    expect((await screen.findAllByText(/A retry was already sent/)).length).toBeGreaterThan(0);
  });

  it.each([
    ['a retry was sent', { retry: 'sent' }, {}, /A retry was sent/],
    ['OpenLinker cannot retry it', { retry: 'unavailable' }, {}, /cannot send this payment again/],
    ['the user cannot write', {}, { canWrite: false }, /declined the payment/],
  ])('should offer no button when %s', async (_name, payment, options, text) => {
    setup(payment, options);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try the payment again' })).not.toBeInTheDocument();
  });

  it('should not call a payment that waits a success', async () => {
    setup({ status: 'pending' });
    expect(await screen.findByText(/did not confirm the payment yet/)).toBeInTheDocument();
  });

  it.each([
    ['the server cannot read it', { status: 'unreadable' }],
    ['the request fails', new Error('down')],
  ])('should warn about an unknown refund when %s', async (_name, payment) => {
    setup(payment, { moneyState: 'in_doubt' });
    expect(await screen.findByText(/before you refund again/)).toBeInTheDocument();
  });

  it('should not ask a channel that has no such payment, or a return that is paid', () => {
    expect(setup({}, { supported: false }).read).not.toHaveBeenCalled();
    cleanup();
    expect(setup({}, { moneyState: 'refunded' }).read).not.toHaveBeenCalled();
  });

  it('should show nothing for a status that this version does not know', async () => {
    const { read } = setup({ status: 'reversed' });
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
