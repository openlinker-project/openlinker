/**
 * Shipping notice retry (#4464)
 *
 * Shown inside the source row of "Informacja o wysyłce" when the sales channel
 * refused the shipping notice: what it answered, the most common cause, and
 * "Wyślij numer ponownie". The cause is offered as the most common one, never
 * as certain: an access refusal (401/403) says only that access was refused.
 *
 * The answer of a retry is not read from the mutation: the server records it
 * in the order's shipping notice, the mutation invalidates the order, and this
 * row either turns "przyjęte" (and this block goes away) or stays refused, in
 * which case the block says the retry got the same answer.
 *
 * @module features/orders/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button } from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useDemoMode } from '../../system';
import { useRetryShippingNoticeTrackingMutation } from '../hooks/use-retry-shipping-notice-tracking-mutation';
import type { ShippingNoticeRow } from './shipping-notice-list.types';

export function ShippingNoticeRetry({
  internalOrderId,
  row,
  showErrorDetail,
}: {
  internalOrderId: string;
  /** The refused source row. */
  row: ShippingNoticeRow;
  showErrorDetail: boolean;
}): ReactElement {
  const copy = useMessages('orders').shippingNotice.retry;
  const format = useFormat();
  const write = useWriteAccess('shipments:write', useDemoMode());
  const retry = useRetryShippingNoticeTrackingMutation();
  // Set once a retry was sent; this block renders only while the row is refused,
  // so a set flag means the retry got the same answer.
  const [retried, setRetried] = useState(false);

  const status = row.accessDeniedStatus;
  const head =
    status !== undefined
      ? interpolate(retried ? copy.headAccessStill : copy.headAccess, { status: String(status) })
      : retried
        ? copy.headStill
        : copy.head;
  const body = status !== undefined ? copy.bodyAccess : copy.body;
  const nothingOwed = retry.isSuccess && retry.data.retried.length === 0;

  return (
    <div className="shipping-notice__why" data-testid="shipping-notice-retry">
      <strong>{head}</strong>
      {retried && row.at ? <p>{interpolate(copy.stillAt, { time: format.time(row.at) })}</p> : null}
      <p>{body}</p>
      {retry.isError ? (
        <Alert tone="error" density="compact">
          {copy.requestError}
        </Alert>
      ) : null}
      {nothingOwed ? <p>{copy.nothingOwed}</p> : null}
      <div className="shipping-notice__actions">
        {write.visible ? (
          <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
            <Button
              tone="primary"
              className="button--sm"
              disabled={write.demoReadOnly || retry.isPending}
              onClick={() =>
                retry.mutate(internalOrderId, {
                  // Nothing sent means no new answer: it must not read as "same answer".
                  onSuccess: (result) => setRetried(result.retried.length > 0),
                })
              }
            >
              {retry.isPending ? copy.sending : copy.send}
            </Button>
          </ReadOnlyLock>
        ) : null}
        <Link className="shipping-notice__link" to={`/connections/${row.connectionId}`}>
          {copy.checkConnection}
        </Link>
      </div>
      <p className="shipping-notice__fine">{write.visible ? copy.automatic : copy.viewer}</p>
      {showErrorDetail && row.errorDetail ? (
        <details className="shipping-notice__raw">
          <summary>{copy.response}</summary>
          <code>{row.errorDetail}</code>
        </details>
      ) : null}
    </div>
  );
}
