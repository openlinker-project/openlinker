/**
 * Receive Unknown (#4624 E5)
 *
 * A parcel arrived that is on no list: the operator finds its order by name,
 * e-mail or order number, and picking the order records a return of every line
 * it sold. The parcel then opens like any other; a line that is not in the box
 * is marked missing there, so nothing is guessed here.
 *
 * @module features/returns/components/receive
 */
import { useState, type ReactElement } from 'react';
import { Button, Input } from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { useConnectionsQuery } from '../../../connections';
import { parseOrderSnapshot, useOrderRowsQuery } from '../../../orders';
import { useRecordReturnMutation } from '../../hooks/use-record-return-mutation';

/** Under two characters a search matches half the shop. */
const MIN_QUERY = 2;
const MAX_HITS = 6;

export function ReceiveUnknown({
  onRecorded,
  onBack,
}: {
  onRecorded: (returnId: string) => void;
  onBack: () => void;
}): ReactElement {
  const copy = useMessages('return-receive');
  const plural = usePlural();
  const [q, setQ] = useState('');
  const term = q.trim();
  const orders = useOrderRowsQuery(
    { search: term },
    { limit: MAX_HITS },
    { enabled: term.length >= MIN_QUERY }
  );
  const connections = useConnectionsQuery();
  const record = useRecordReturnMutation();

  const pick = (internalOrderId: string, sourceConnectionId: string, snapshot: Record<string, unknown>): void => {
    if (record.isPending) return;
    const lines = parseOrderSnapshot(snapshot).items.map((item) => ({
      sku: item.sku ?? null,
      name: item.name ?? null,
      reason: 'withdrawal',
      quantityAdvised: item.quantity,
    }));
    record.mutate(
      { internalOrderId, sourceConnectionId, lines, acknowledgeOverReturn: true },
      { onSuccess: (result) => onRecorded(result.returnId) }
    );
  };

  const hits = term.length >= MIN_QUERY ? orders.data?.items ?? [] : [];
  return (
    <section className="rv-card rv-scan">
      <h2>{copy.unknown.title}</h2>
      <p>{copy.unknown.hint}</p>
      <Input aria-label={copy.unknown.label} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {hits.length > 0 ? (
        <ul className="rv-hits">
          {hits.map((order) => {
            const parsed = parseOrderSnapshot(order.orderSnapshot);
            const buyer = [parsed.shippingAddress?.firstName, parsed.shippingAddress?.lastName]
              .filter(Boolean)
              .join(' ');
            const units = parsed.items.reduce((n, item) => n + item.quantity, 0);
            const channel = connections.data?.find((c) => c.id === order.sourceConnectionId)?.name;
            const when = parsed.placedAt ?? order.createdAt;
            const meta = [
              channel,
              plural(units, copy.unknown.products, { n: units }),
              when ? formatDayMonth(when) : null,
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <li key={order.internalOrderId}>
                <span className="rv-mono">#{parsed.orderNumber ?? order.internalOrderId}</span>
                <b>{buyer}</b>
                <span className="rv-muted">{meta}</span>
                <Button
                  tone="secondary"
                  disabled={record.isPending}
                  onClick={() => pick(order.internalOrderId, order.sourceConnectionId, order.orderSnapshot)}
                >
                  {copy.unknown.pick}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {term.length >= MIN_QUERY && orders.isSuccess && hits.length === 0 ? (
        <p className="rv-hint">{copy.unknown.empty}</p>
      ) : null}
      {orders.isError ? (
        <p className="rv-hint" role="alert">
          {interpolate(copy.unknown.error, { message: describeApiError(orders.error, 'returns') })}
        </p>
      ) : record.isError ? (
        <p className="rv-hint" role="alert">
          {interpolate(copy.unknown.recordError, { message: describeApiError(record.error, 'returns') })}
        </p>
      ) : null}
      <p className="rv-note">
        {copy.unknown.none}{' '}
        <button type="button" className="rv-link" onClick={onBack}>
          {copy.unknown.noOrder}
        </button>
      </p>
    </section>
  );
}
