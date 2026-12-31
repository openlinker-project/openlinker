/**
 * One sentence for a refund payment that was not tried again (#4695). The
 * channel's own words follow only when it refused.
 *
 * @module apps/web/src/features/returns/lib
 */
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { getMessages } from '../../../shared/i18n';

export function describeRefundPaymentError(error: unknown): string {
  const byReason: Readonly<Record<string, string>> = getMessages('returns').refundPayment.errors;
  const reason = error instanceof ApiError ? error.params.reason : undefined;
  const sentence = typeof reason === 'string' ? byReason[reason] : undefined;
  if (sentence === undefined) {
    return describeApiError(error, 'returns');
  }
  const words = error instanceof ApiError ? error.providerMessage : undefined;
  return words === undefined ? sentence : `${sentence} ${words}`;
}
