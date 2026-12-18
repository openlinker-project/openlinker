/**
 * Order Destination-Routing Badge (#2703 / #2704)
 *
 * Renders why a routing decision left an order's destination fan-out narrowed,
 * as a `StatusBadge`, from ONE component used by both the desktop row and the
 * mobile card.
 *
 * **Why the list needs it at all.** On a row, an order with no destination rows
 * reads "No destinations" whatever the cause - which is the conflation #2703 set
 * out to remove: "the router sent this nowhere" (a decision), "its routed
 * destination is disabled" (a fault) and "nothing is configured" (a state) are
 * three different things for the operator. The detail page already says which;
 * this puts the same answer on the row.
 *
 * **It belongs to the STATUS group**, beside health and never inside it:
 * `OrderHealthValues` is a partition whose values sum to the KPI cards, so a
 * routing value there would double-count or hide a sync failure (the placement
 * rule the hold and stock-at-risk badges follow).
 *
 * **Tone comes from the vocabulary, not from this file.** A reason in
 * `DESTINATION_ROUTING_ATTENTION_REASONS` is a fault or a misconfiguration and
 * renders as a warning; `routed-to-no-destination` is a working router making a
 * decision and renders neutrally, which is also why the filter chip never counts
 * it - the badge is its only list signal.
 *
 * **An attention reason is a warning mark, not a badge.** A row already carries
 * several status badges, so a fault the operator may act on renders as the
 * shared warning triangle; hovering or tapping it says what happened and, for
 * `no-active-destination`, which destination shops are switched off, each a
 * link to its settings. The neutral decision reasons keep their quiet badge.
 *
 * Renders nothing for an absent or UNRECOGNISED reason (a value written by a
 * newer release and then rolled back): `resolveDestinationRoutingCopy` declines
 * to invent a label, and a confident wrong sentence is worse than none.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { StatusBadge, WarningPopoverTooltip } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import { useConnectionsQuery } from '../../connections';
import {
  DESTINATION_ROUTING_ATTENTION_REASONS,
  isDestinationRoutingBlockReason,
  resolveDestinationRoutingCopy,
} from '../lib/destination-routing';

/**
 * - `full`: a neutral reason as a badge; a fault as a warning badge with the
 *   warning mark beside it (the order peek, the mobile card).
 * - `neutral`: neutral reasons only; the table shows faults in its own column.
 * - `mark`: faults only, as the bare warning mark (the table's warnings column).
 */
export type OrderDestinationRoutingDisplay = 'full' | 'neutral' | 'mark';

interface OrderDestinationRoutingBadgeProps {
  /** The row's `destinationRoutingBlockReason`; absent or unknown renders nothing. */
  reason: string | null | undefined;
  display?: OrderDestinationRoutingDisplay;
  /** The order's own connection, never listed as a destination. */
  sourceConnectionId?: string;
  /** Compact badge for a table row / card badge-row. */
  compact?: boolean;
}

export function OrderDestinationRoutingBadge({
  reason,
  sourceConnectionId,
  display = 'full',
  compact = false,
}: OrderDestinationRoutingBadgeProps): ReactElement | null {
  const orders = useMessages('orders');
  const copy = resolveDestinationRoutingCopy(reason, orders);
  if (copy === null) return null;

  const needsAttention =
    isDestinationRoutingBlockReason(reason) && DESTINATION_ROUTING_ATTENTION_REASONS.includes(reason);

  if (needsAttention) {
    if (display === 'neutral') return null;
    const mark = (
      <DestinationRoutingWarning
        label={copy.label}
        hint={copy.hint}
        listOffline={reason === 'no-active-destination'}
        sourceConnectionId={sourceConnectionId}
      />
    );
    if (display === 'mark') return mark;
    return (
      <span className="order-destination-routing-status">
        <StatusBadge tone="warning" withDot compact={compact}>
          {copy.label}
        </StatusBadge>
        {mark}
      </span>
    );
  }
  if (display === 'mark') return null;

  return (
    // `StatusBadge` takes no `title`, so the hint rides on a wrapper and is also
    // written out for a screen reader.
    <span className="order-destination-routing-badge" title={copy.hint}>
      <StatusBadge tone="neutral" withDot compact={compact}>
        {copy.label}
      </StatusBadge>
      <span className="sr-only">{` - ${copy.hint}`}</span>
    </span>
  );
}

function DestinationRoutingWarning({
  label,
  hint,
  listOffline,
  sourceConnectionId,
}: {
  label: string;
  hint: string;
  listOffline: boolean;
  sourceConnectionId: string | undefined;
}): ReactElement {
  const words = useMessages('orders').destinationRouting;
  // Shared cache with every other connections read on the page, so a row
  // costs no request of its own.
  const connections = useConnectionsQuery(undefined, { enabled: listOffline });
  const offline = listOffline
    ? (connections.data ?? []).filter(
        (connection) =>
          connection.id !== sourceConnectionId &&
          connection.status !== 'active' &&
          connection.enabledCapabilities.includes('OrderProcessorManager')
      )
    : [];

  return (
    // The mark sits inside a clickable row; a tap on it must not also open the order.
    <span
      className="order-destination-routing-warning"
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <WarningPopoverTooltip label={label} title={label} width={300} align="start">
        <div className="order-destination-routing-warning__body">
          <p>{hint}</p>
          {offline.length > 0 ? (
            <ul className="order-destination-routing-warning__list" aria-label={words.offlineDestinations}>
              {offline.map((connection) => (
                <li key={connection.id}>
                  <Link className="link" to={`/connections/${connection.id}`}>
                    {connection.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </WarningPopoverTooltip>
    </span>
  );
}
