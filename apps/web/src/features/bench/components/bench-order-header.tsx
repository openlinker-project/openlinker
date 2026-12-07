/**
 * The order line above the stage (#4348)
 *
 * Chrome, not content: it stays put while the parcel below changes. Back to the
 * list (icon only on a phone), the copyable reference, the buyer, the parcel's
 * state in a word, the order total (hidden on a phone) and the ship-by time with
 * what is left. The channel chip (#4367) and gift chip (#4368) join when the API
 * carries them.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useSession } from '../../../shared/auth/use-session';
import { formatAmount } from '../../../shared/format/format-amount';
import { isOfficeRole, toCardRole } from '../../../shared/types/card-role.types';
import { PlatformChip } from '../../../shared/ui';
import { CopyCode } from '../../../shared/ui/copy-code';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { BenchParcel } from '../api/bench-parcel.types';
import { describeQueueDeadline } from '../lib/bench-queue-deadline';
import { formatQueueRelative } from './bench-queue-row';
import { OrderNumber, formatOrderNumber } from '../../orders';
import { BenchIcon } from './bench-icons';

export type BenchOrderState = 'open' | 'closed' | 'held' | 'done';

/** What the header reads. A parcel that cannot be read has only the queue row's share of it. */
export type BenchOrderHeaderParcel = Pick<
  BenchParcel,
  'orderId' | 'orderReference' | 'channel' | 'buyerName' | 'isGiftOrder' | 'totalAmount' | 'currency' | 'dispatchByAt'
>;

export interface BenchOrderHeaderProps {
  readonly parcel: BenchOrderHeaderParcel;
  readonly state: BenchOrderState;
  readonly phone: boolean;
  readonly onBack: () => void;
  readonly now?: Date;
}

export function BenchOrderHeader({
  parcel,
  state,
  phone,
  onBack,
  now = new Date(),
}: BenchOrderHeaderProps): ReactElement {
  const copy = useMessages('bench');
  const stage = copy.stage;
  const due = describeQueueDeadline(parcel.dispatchByAt, now);
  const { session } = useSession();
  // Staff open the order from here; a packer cannot read `/orders`, so it stays copyable text.
  const orderLink =
    parcel.orderId !== undefined && isOfficeRole(toCardRole(session.user?.role))
      ? `/orders/${encodeURIComponent(parcel.orderId)}`
      : undefined;
  return (
    <div className="bench-order" data-testid="bench-order-header">
      <button type="button" className="bench-btn bench-btn--ghost bench-back-list" onClick={onBack}>
        <BenchIcon.Back size={15} />
        {phone ? null : stage.back}
      </button>
      {orderLink === undefined ? (
        <CopyCode text={parcel.orderReference} label={formatOrderNumber(parcel.orderReference)} />
      ) : (
        <OrderNumber
          value={parcel.orderReference}
          to={orderLink}
          className="bench-copy bench-order__ref"
        />
      )}
      {parcel.channel == null ? null : (
        <PlatformChip platform={parcel.channel.platformType} name={parcel.channel.name} />
      )}
      {parcel.buyerName === null ? null : (
        <span className="bench-order__buyer">{parcel.buyerName}</span>
      )}
      <span className="bench-qmeta">{stage.state[state]}</span>
      {parcel.isGiftOrder === true ? (
        <span className="bench-chip">
          <BenchIcon.Gift size={13} />
          {stage.closed.giftChip}
        </span>
      ) : null}
      {parcel.totalAmount === null || phone ? null : (
        <span className="bench-order__muted">
          {formatAmount(parcel.totalAmount, parcel.currency ?? undefined)}
        </span>
      )}
      <span className="bench-sp" />
      {parcel.dispatchByAt === null ? null : (
        <span className="bench-order__due">
          <BenchIcon.Clock size={15} />
          {interpolate(stage.shipBy, { time: due.time })}
          {phone ? null : (
            <span className={due.tone === 'late' ? 'bench-order__late' : undefined}>
              {interpolate(stage.shipIn, {
                rel: formatQueueRelative(due.relative, copy.queue.deadline),
              })}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
