/**
 * Handed over today (#831)
 *
 * Every handover made today, across the carrier accounts on the screen, newest
 * first, each with its protocol. One list under the cards, so the operator
 * finds this morning's protocol in one place instead of on whichever card it
 * came from.
 *
 * @module features/shipments/components
 */
import type { ReactElement } from 'react';
import { Alert, Button } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useFormat, useMessages, usePlural } from '../../../shared/i18n';
import {
  useCourierHandoversQueries,
  useHandoverProtocolDownload,
  useRetryHandoverProtocolMutation,
} from '../hooks/use-courier-handover';

export interface CourierHandoversTodayProps {
  connections: readonly { id: string; name: string }[];
  since: string;
}

export function CourierHandoversToday(props: CourierHandoversTodayProps): ReactElement | null {
  const copy = useMessages('shipments').courierHandover;
  const format = useFormat();
  const plural = usePlural();
  const protocol = useHandoverProtocolDownload();
  // One retry at a time; the answer refreshes the list, so a fetched protocol shows up in its row.
  const retry = useRetryHandoverProtocolMutation();
  const results = useCourierHandoversQueries(
    props.connections.map((c) => c.id),
    props.since
  );
  const rows = results
    .flatMap((r, i) =>
      (r.data ?? []).map((h) => ({ ...h, connectionName: props.connections[i].name }))
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (rows.length === 0) return null;
  return (
    <section className="handover-today" aria-labelledby="handover-today-title">
      <h2 id="handover-today-title">{copy.today.title}</h2>
      <ul>
        {rows.map((h) => (
          <li key={h.id}>
            <span className="handover-today__time">{format.time(h.createdAt)}</span>
            <span className="handover-today__who">{h.connectionName}</span>
            <span className="handover-today__count">
              {plural(h.shipmentIds.length, copy.today.parcels)}
            </span>
            {h.hasProtocol ? (
              <Button
                tone="ghost"
                disabled={protocol.isDownloading}
                onClick={() => void protocol.download(h.id)}
              >
                {copy.done.download}
              </Button>
            ) : h.protocolIssue ? (
              <span className="handover-today__issue">
                <span className="muted-text" title={h.protocolIssueMessage ?? undefined}>
                  {h.protocolIssue === 'later' ? copy.today.protocolLater : copy.today.protocolFailed}
                </span>
                <Button
                  tone="ghost"
                  disabled={retry.isPending}
                  onClick={() => retry.mutate(h.id)}
                >
                  {retry.isPending && retry.variables === h.id
                    ? copy.protocolIssue.retrying
                    : copy.protocolIssue.retry}
                </Button>
              </span>
            ) : (
              <span className="muted-text">{copy.today.noProtocol}</span>
            )}
          </li>
        ))}
      </ul>
      {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
      {retry.error ? <Alert tone="error">{describeApiError(retry.error)}</Alert> : null}
    </section>
  );
}
