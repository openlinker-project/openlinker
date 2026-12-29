/**
 * useSettleReturn (#4624): one click refunds, claims the commission, issues the
 * correction and e-mails it, in that order, and stops after a refund that did
 * not go out.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useSettleReturn, type SettleReturnInput } from './use-settle-return';
import { ApiClientProvider } from '../../../app/api/api-client-provider';
import { createMockApiClient } from '../../../test/test-utils';
import type {
  ConfirmReturnRefundResult,
  ReturnCorrectionProposal,
  ReturnCorrectionProposalLine,
} from '../api/returns.types';

const RETURN_ID = 'ol_return_1';
const INVOICE_ID = 'inv_1';

function line(overrides: Partial<ReturnCorrectionProposalLine> = {}): ReturnCorrectionProposalLine {
  return {
    returnLineId: 'rl_1',
    lineIndex: 0,
    name: 'Kubek',
    sku: null,
    quantityDisposed: 1,
    status: 'matched',
    candidates: [],
    selectedOriginalLineNumber: 1,
    newQuantity: 1,
    noMatchReason: null,
    noMatchExplanation: null,
    candidatesPriceOrRateDiffer: false,
    ...overrides,
  };
}

function proposal(overrides: Partial<ReturnCorrectionProposal> = {}): ReturnCorrectionProposal {
  return {
    returnId: RETURN_ID,
    internalOrderId: 'ol_order_1',
    invoiceRecordId: INVOICE_ID,
    invoiceConnectionId: 'conn_inv',
    invoiceDocumentNumber: 'FV/1',
    currency: 'PLN',
    lines: [line()],
    delivery: {
      status: 'creditable',
      candidates: [
        { originalLineNumber: 3, name: 'Delivery', quantity: 1, unitPriceGross: 15, taxRate: '23' },
      ],
    },
    ...overrides,
  };
}

function input(overrides: Partial<SettleReturnInput> = {}): SettleReturnInput {
  return {
    amount: '40.00',
    currency: 'PLN',
    claimCommission: true,
    correction: proposal(),
    creditDelivery: false,
    locale: 'pl',
    ...overrides,
  };
}

function refundResult(moneyState: string): ConfirmReturnRefundResult {
  return {
    moneyState,
    claimedLineIds: ['rl_1'],
    moneyMoved: moneyState === 'refunded',
    refundRecordWritten: true,
    refundRecordId: 'rr_1',
    providerMessage: null,
  };
}

function setup() {
  const returns = {
    confirmRefund: vi.fn().mockResolvedValue(refundResult('refunded')),
    claimCommission: vi.fn().mockResolvedValue({ supported: true, lines: [] }),
  };
  const invoicing = {
    issueCorrection: vi.fn().mockResolvedValue({ id: 'inv_corr_1' }),
    sendEmail: vi.fn().mockResolvedValue(undefined),
  };
  const apiClient = createMockApiClient({ returns, invoicing });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider client={apiClient}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useSettleReturn(RETURN_ID), { wrapper });
  return { returns, invoicing, invalidateSpy, result };
}

describe('useSettleReturn (#4624)', () => {
  it('should refund, claim, issue the correction and e-mail it when every step succeeds', async () => {
    const { returns, invoicing, result } = setup();

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(returns.confirmRefund).toHaveBeenCalledWith(RETURN_ID, {
      amount: '40.00',
      currency: 'PLN',
      reason: 'withdrawal',
    });
    expect(returns.claimCommission).toHaveBeenCalledWith(RETURN_ID);
    expect(invoicing.issueCorrection).toHaveBeenCalledWith(INVOICE_ID, {
      lines: [{ originalLineNumber: 1, newQuantity: 1 }],
      idempotencyKey: `return:${RETURN_ID}:correction:${INVOICE_ID}`,
    });
    expect(invoicing.sendEmail).toHaveBeenCalledWith('inv_corr_1', { locale: 'pl' });
    expect(result.current.data).toEqual({
      refund: refundResult('refunded'),
      commission: { supported: true, lines: [] },
      commissionError: null,
      correction: { status: 'issued', invoiceId: 'inv_corr_1', emailed: true },
    });
  });

  it('should add the delivery lines at quantity zero when the operator credits a creditable delivery', async () => {
    const { invoicing, result } = setup();

    result.current.mutate(input({ creditDelivery: true }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoicing.issueCorrection).toHaveBeenCalledWith(
      INVOICE_ID,
      expect.objectContaining({
        lines: [
          { originalLineNumber: 1, newQuantity: 1 },
          { originalLineNumber: 3, newQuantity: 0 },
        ],
      })
    );
  });

  it('should leave out delivery when the operator credits it but the proposal marks it not creditable', async () => {
    const { invoicing, result } = setup();

    result.current.mutate(
      input({
        creditDelivery: true,
        correction: proposal({ delivery: { status: 'unidentifiable', candidates: [] } }),
      })
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoicing.issueCorrection).toHaveBeenCalledWith(
      INVOICE_ID,
      expect.objectContaining({
        lines: [{ originalLineNumber: 1, newQuantity: 1 }],
      })
    );
  });

  it('should skip the commission claim when the operator turned it off', async () => {
    const { returns, result } = setup();

    result.current.mutate(input({ claimCommission: false }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(returns.claimCommission).not.toHaveBeenCalled();
    expect(result.current.data?.commission).toBeNull();
    expect(result.current.data?.correction.status).toBe('issued');
  });

  it.each(['denied', 'in_doubt'])(
    'should stop after the refund when the money state is %s',
    async (state) => {
      const { returns, invoicing, result } = setup();
      returns.confirmRefund.mockResolvedValueOnce(refundResult(state));

      result.current.mutate(input());

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(returns.claimCommission).not.toHaveBeenCalled();
      expect(invoicing.issueCorrection).not.toHaveBeenCalled();
      expect(invoicing.sendEmail).not.toHaveBeenCalled();
      expect(result.current.data).toEqual({
        refund: refundResult(state),
        commission: null,
        commissionError: null,
        correction: { status: 'none' },
      });
    }
  );

  it('should report no correction when there is no proposal to issue', async () => {
    const { invoicing, result } = setup();

    result.current.mutate(input({ correction: null }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoicing.issueCorrection).not.toHaveBeenCalled();
    expect(result.current.data?.correction).toEqual({ status: 'none' });
  });

  it('should report no correction when no line is matched and delivery is not credited', async () => {
    const { invoicing, result } = setup();

    result.current.mutate(
      input({
        correction: proposal({
          lines: [
            line({ status: 'ambiguous', selectedOriginalLineNumber: null }),
            line({ status: 'matched', newQuantity: null }),
          ],
        }),
      })
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoicing.issueCorrection).not.toHaveBeenCalled();
    expect(result.current.data?.correction).toEqual({ status: 'none' });
  });

  it('should report the correction as failed and keep the refund when issuing it rejects', async () => {
    const { invoicing, result } = setup();
    const error = new Error('provider down');
    invoicing.issueCorrection.mockRejectedValueOnce(error);

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invoicing.sendEmail).not.toHaveBeenCalled();
    expect(result.current.data?.refund.moneyState).toBe('refunded');
    expect(result.current.data?.correction).toEqual({ status: 'failed', error });
  });

  it('should report the correction as issued but not e-mailed when the e-mail fails', async () => {
    const { invoicing, result } = setup();
    invoicing.sendEmail.mockRejectedValueOnce(new Error('smtp'));

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.correction).toEqual({
      status: 'issued',
      invoiceId: 'inv_corr_1',
      emailed: false,
    });
  });

  it('should report the commission failure and still issue the correction when the commission claim rejects', async () => {
    const { returns, invoicing, result } = setup();
    const failure = new Error('claim refused');
    returns.claimCommission.mockRejectedValueOnce(failure);

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.commission).toBeNull();
    expect(result.current.data?.commissionError).toBe(failure);
    expect(invoicing.issueCorrection).toHaveBeenCalled();
  });

  it('should refresh returns and invoicing when the settle succeeds', async () => {
    const { invalidateSpy, result } = setup();

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['returns'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['invoicing'] });
  });

  it('should still refresh returns and invoicing when the refund rejects', async () => {
    const { returns, invalidateSpy, result } = setup();
    returns.confirmRefund.mockRejectedValueOnce(new Error('409'));

    result.current.mutate(input());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['returns'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['invoicing'] });
  });
});
