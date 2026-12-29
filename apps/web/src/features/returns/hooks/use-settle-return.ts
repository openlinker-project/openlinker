/**
 * "Zwróć w {kanał}" on the return page (#4624, mockup rma-v2): one operator
 * click settles the return in the order the mockup's steps state it.
 *
 * 1. Refund the money (sent through the channel when the connection opted in).
 * 2. File the commission claim, when the operator left the switch on.
 * 3. Issue the invoice correction the proposal describes, with the delivery
 *    lines when the operator credited delivery, and send it by e-mail.
 *
 * Steps 2-3 run only after the money is refunded and each reports its own
 * outcome: a correction that fails does not undo a refund that went out.
 * The correction carries a deterministic idempotency key, so a second click
 * can never issue it twice.
 *
 * @module apps/web/src/features/returns/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  CommissionClaimResult,
  ConfirmReturnRefundResult,
  ReturnCorrectionProposal,
} from '../api/returns.types';

export interface SettleReturnInput {
  amount: string;
  currency: string;
  claimCommission: boolean;
  /** The proposal to issue, or null when there is nothing to correct. */
  correction: ReturnCorrectionProposal | null;
  creditDelivery: boolean;
  locale: 'pl' | 'en';
}

export interface SettleReturnResult {
  refund: ConfirmReturnRefundResult;
  commission: CommissionClaimResult | null;
  /** Why the commission claim failed; the refund already went out, so this never fails the settle. */
  commissionError: unknown;
  correction:
    | { status: 'none' }
    | { status: 'issued'; invoiceId: string; emailed: boolean }
    | { status: 'failed'; error: unknown };
}

export function useSettleReturn(
  returnId: string
): UseMutationResult<SettleReturnResult, unknown, SettleReturnInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      const refund = await apiClient.returns.confirmRefund(returnId, {
        amount: input.amount,
        currency: input.currency,
        reason: 'withdrawal',
      });
      const settled = refund.moneyState !== 'denied' && refund.moneyState !== 'in_doubt';
      let commission: CommissionClaimResult | null = null;
      let commissionError: unknown = null;
      if (settled && input.claimCommission) {
        try {
          commission = await apiClient.returns.claimCommission(returnId);
        } catch (error) {
          commissionError = error;
        }
      }
      if (!settled || input.correction === null) {
        return { refund, commission, commissionError, correction: { status: 'none' } };
      }
      const proposal = input.correction;
      const lines = [
        ...proposal.lines.flatMap((line) =>
          line.status === 'matched' &&
          line.selectedOriginalLineNumber !== null &&
          line.newQuantity !== null
            ? [
                {
                  originalLineNumber: line.selectedOriginalLineNumber,
                  newQuantity: line.newQuantity,
                },
              ]
            : []
        ),
        ...(input.creditDelivery && proposal.delivery.status === 'creditable'
          ? proposal.delivery.candidates.map((c) => ({
              originalLineNumber: c.originalLineNumber,
              newQuantity: 0,
            }))
          : []),
      ];
      if (lines.length === 0)
        return { refund, commission, commissionError, correction: { status: 'none' } };
      try {
        const issued = await apiClient.invoicing.issueCorrection(proposal.invoiceRecordId, {
          lines,
          idempotencyKey: `return:${returnId}:correction:${proposal.invoiceRecordId}`,
        });
        const emailed = await apiClient.invoicing
          .sendEmail(issued.id, { locale: input.locale })
          .then(
            () => true,
            () => false
          );
        return {
          refund,
          commission,
          commissionError,
          correction: { status: 'issued', invoiceId: issued.id, emailed },
        };
      } catch (error) {
        return { refund, commission, commissionError, correction: { status: 'failed', error } };
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['returns'] });
      void queryClient.invalidateQueries({ queryKey: ['invoicing'] });
    },
  });
}
