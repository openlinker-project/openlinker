/**
 * Return refund payment notice (#4695)
 *
 * Some channels accept a refund first and pay it later. This notice shows what
 * the channel says about that payment, and lets the operator repeat a declined
 * one.
 *
 * It renders only what the operator has to know: a payment that waits, a
 * declined one, and a failed read when OpenLinker itself does not know the
 * result of the refund. A paid refund is already on the page. The retry sends
 * real money, so it asks first, and it is offered only when the server says that
 * the payment is declined now.
 *
 * @module apps/web/src/features/returns/components
 */
import { Alert, Button, ConfirmDialog } from '@openlinker/ui';
import { useState, type ReactElement } from 'react';

import { describeRefundPaymentError } from '../lib/refund-payment-error';
import { useMessages, interpolate } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  useRetryRefundPaymentMutation,
  useReturnRefundPaymentQuery,
} from '../hooks/use-return-refund-payment';
import type { ReturnDetail } from '../api/returns.types';

interface ReturnRefundPaymentNoticeProps {
  detail: ReturnDetail;
  channel: string;
  canWrite: boolean;
}

export function ReturnRefundPaymentNotice({
  detail,
  channel,
  canWrite,
}: ReturnRefundPaymentNoticeProps): ReactElement | null {
  const copy = useMessages('returns').refundPayment;
  const inDoubt = detail.lines.some((line) => line.moneyState === 'in_doubt');
  const settled =
    detail.lines.length > 0 && detail.lines.every((line) => line.moneyState === 'refunded');
  const query = useReturnRefundPaymentQuery(
    detail.id,
    detail.refundPaymentSupported === true && !settled
  );
  const retry = useRetryRefundPaymentMutation(detail.id);
  const { showToast } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const payment = query.data;

  if (query.isError || payment?.status === 'unreadable') {
    return inDoubt ? <Alert tone="warning">{interpolate(copy.unreadable, { channel })}</Alert> : null;
  }
  if (payment?.status === 'none') {
    return inDoubt ? <Alert tone="info">{interpolate(copy.none, { channel })}</Alert> : null;
  }
  if (payment?.status === 'pending') {
    return <Alert tone="info">{interpolate(copy.pending, { channel })}</Alert>;
  }
  if (payment?.status === 'refunded') {
    return inDoubt ? <Alert tone="info">{interpolate(copy.refunded, { channel })}</Alert> : null;
  }
  if (payment?.status !== 'declined') {
    return null;
  }

  const reasons: Readonly<Record<string, string>> = copy.declineReasons;
  const reason = payment.declineReason === null ? null : reasons[payment.declineReason] ?? payment.declineReason;
  const canRetry = payment.retry === 'available' && canWrite;

  return (
    <Alert tone="error" title={interpolate(copy.declinedTitle, { channel })}>
      {reason === null ? null : <p>{reason}</p>}
      <p>
        {payment.retry === 'sent'
          ? interpolate(copy.retrySent, { channel })
          : payment.retry === 'available'
            ? copy.retryHint
            : interpolate(copy.retryUnavailable, { channel })}
      </p>
      {canRetry ? (
        <Button tone="secondary" disabled={retry.isPending} onClick={() => setConfirmOpen(true)}>
          {copy.retry}
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={copy.confirmTitle}
        description={interpolate(copy.confirmBody, { channel })}
        confirmLabel={copy.confirm}
        tone="danger"
        initialFocus="cancel"
        isConfirming={retry.isPending}
        onConfirm={() =>
          retry.mutate(undefined, {
            onSettled: () => setConfirmOpen(false),
            onSuccess: () =>
              showToast({ tone: 'success', description: interpolate(copy.retryToast, { channel }) }),
            onError: (error) =>
              showToast({ tone: 'error', description: describeRefundPaymentError(error) }),
          })
        }
      />
    </Alert>
  );
}
