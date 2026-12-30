/**
 * Order Detail Header
 *
 * Operator-cockpit header for the order-detail page (#924): title + derived
 * health badge + lifecycle badge, the source's order number (its OpenLinker id
 * behind a click, #4340), the role-labelled
 * source → destination route, received timestamp (absolute + relative), and a
 * one-line order-contents summary with a clickable product link. All values
 * come from data already on the `OrderRecord` / parsed snapshot — no new
 * backend fields.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement, ReactNode } from 'react';

import {
  ClassifyPaymentPopover,
  ConnectionEntityLabel,
  readCatalogueMode,
  useConnectionsQuery,
  useSalesSpaceTag,
  usePaymentMapSupportQuery,
} from '../../connections';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { useDemoMode } from '../../system';
import { CopyCode, Popover, PopoverContent, PopoverTrigger, StatusBadge, TimeDisplay } from '@openlinker/ui';
import type { StatusBadgeTone } from '@openlinker/ui';
import { interpolate, renderRich, useFormat, useMessages } from '../../../shared/i18n';
import { formatOrderNumber } from './order-number';
import type { OrderRecord } from '../api/orders.types';
import { minorUnitExponentFor } from '../../invoicing';
import { paymentMethodChipLabel } from '../lib/payment-method';
import { OrderRefundStateBadge } from './order-refund-state-badge';
import type { ParsedOrderSnapshot, PaymentStatus } from '../api/order-snapshot.schema';
import { deriveHealthLevel, healthLabel, rollupSyncStatus, type OrderHealthLevel } from '../lib/order-health';
import { isHandledInOpenLinker } from '../lib/handled-in-openlinker';
import { OrderPhaseOrWaitingBadge } from './order-phase-or-waiting-badge';
import { OrderConnectionChip } from './order-connection-chip';
import { OrderEditedBadge } from './order-edited-badge';

interface OrderDetailHeaderProps {
  order: OrderRecord;
  snapshot: ParsedOrderSnapshot;
  /**
   * The tags line (#3533, mockup M3) — a slot, not a dependency, so the
   * header stays display-only and the page decides what fills it. Rendered
   * between the id/route line and the contents summary.
   */
  tags?: ReactNode;
  /** Page actions (edit, cancel, ...), shown in the header card (#4286). */
  actions?: ReactNode;
  /** Strip along the bottom of the card, e.g. the Next step card (#4286). */
  footer?: ReactNode;
  /** Colour of the card's top bar: the tone of the next step, or `ok` when there is none. */
  accent?: 'error' | 'warning' | 'info' | 'ok';
  /** How many problems the page names; shown as "All issues (N)" beside the status. */
  issuesCount?: number;
  onShowIssues?: () => void;
  /** Buyer name, shown under the title when the snapshot carries one (PII-gated upstream). */
  buyerName?: string | null;
  /** One line about delivery (carrier, pickup point) and the ship-by deadline. */
  deliveryFact?: string | null;
  shipByFact?: { iso: string; tone: StatusBadgeTone } | null;
  channelName?: string | null;
  /** The most urgent problem as a status pill; falls back to the health badge when there is none. */
  statusPill?: { tone: StatusBadgeTone; label: string } | null;
}

const HEALTH_TONE: Record<OrderHealthLevel, StatusBadgeTone> = {
  attention: 'error',
  pending: 'warning',
  healthy: 'success',
  not_applicable: 'neutral',
  unknown: 'neutral',
};


/** C-23: OL cancelled the order but the channel snapshot has not caught up. */
export function isChannelStatusStale(phase: string | null | undefined, channelStatus: string): boolean {
  return phase === 'cancelled' && channelStatus.toLowerCase() !== 'cancelled';
}

export function OrderDetailHeader({
  order,
  snapshot,
  tags,
  actions,
  footer,
  accent = 'ok',
  issuesCount = 0,
  onShowIssues,
  buyerName = null,
  deliveryFact = null,
  shipByFact = null,
  channelName = null,
  statusPill = null,
}: OrderDetailHeaderProps): ReactElement {
  const copy = useMessages('orders').orderDetailHeader;
  const paymentLabels: Record<PaymentStatus, string> = copy.payment;
  const format = useFormat();
  const rollup = rollupSyncStatus(order.syncStatus);
  const healthLevel = deriveHealthLevel(rollup);
  const salesSpace = useSalesSpaceTag(order.sourceConnectionId);
  const handledCopy = useMessages('orders').handledInOpenLinker;
  // #4531 - a no-catalogue source has no stock to read; say where the stock comes from.
  const handledHere = healthLevel === 'unknown' && isHandledInOpenLinker(order);
  const connections = useConnectionsQuery(undefined, { enabled: handledHere });
  const sourceConnection = connections.data?.find((c) => c.id === order.sourceConnectionId);
  const offerStock = handledHere && sourceConnection !== undefined && readCatalogueMode(sourceConnection.config) === 'none';
  const methodLabel = paymentMethodChipLabel(snapshot.paymentMethod, snapshot.paymentStatus);
  const paymentKindsCopy = useMessages('connections').paymentKinds;
  const paymentWrite = useWriteAccess('connections:write', useDemoMode());
  // #3775 - a payment the source named but OpenLinker could not read: say so,
  // and let the operator answer it once for every order that carries it.
  const unknownPayment =
    (snapshot.paymentMethod === undefined || snapshot.paymentMethod === 'unknown') &&
    snapshot.sourcePaymentMethod !== undefined
      ? snapshot.sourcePaymentMethod
      : null;
  // Only a source that classifies through the map (not Allegro, for one) can
  // use an answer; elsewhere the next sync would write `unknown` back over it.
  const paymentMapSupport = usePaymentMapSupportQuery(order.sourceConnectionId, {
    enabled: unknownPayment !== null,
  }).data?.mapSupport;
  const canClassifyPayment = paymentWrite.canWrite && paymentMapSupport === 'supported';

  // The source's number leads (#4340); the internal id stands in only when the source gave none.
  const sourceNumber = snapshot.orderNumber?.trim() || null;
  const rawNumber = sourceNumber ?? order.internalOrderId;


  return (
    <header className="order-header order-header--card" data-accent={accent}>
      <div className="order-header__body">
      <div className="order-header__main">
      <div className="order-header__top">
        <h1 className="order-header__title">
          {renderRich(copy.title, {
            num: (text) => (
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="order-header__number"
                    title={rawNumber}
                  >
                    {text}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="order-ids-pop" align="start">
                  <dl className="order-ids-pop__list">
                    {sourceNumber === null ? null : (
                      <>
                        <dt>{copy.sourceNumber}</dt>
                        <dd>
                          <CopyCode text={sourceNumber} />
                        </dd>
                      </>
                    )}
                    <dt>{copy.openLinkerId}</dt>
                    <dd>
                      <CopyCode text={order.internalOrderId} />
                    </dd>
                  </dl>
                </PopoverContent>
              </Popover>
            ),
          }, { number: formatOrderNumber(rawNumber) })}
        </h1>
        <span className="order-header__channel">
          {salesSpace ? (
            <OrderConnectionChip connectionId={order.sourceConnectionId} />
          ) : channelName ? (
            <>
              <span className="order-header__avatar" aria-hidden="true">
                {channelName.trim().charAt(0).toUpperCase()}
              </span>
              {channelName}
            </>
          ) : (
            <ConnectionEntityLabel connectionId={order.sourceConnectionId} showId={false} showCopy={false} />
          )}
        </span>
      </div>

      {/* Lead with the buyer-placed-on-marketplace time (#926) when available;
          fall back to the record's ingestion `createdAt` (NOT snapshot.createdAt,
          which is vestigial) for older records / sources without a placed time. */}
      <div className="order-header__identity">
        {buyerName ? <strong>{buyerName}</strong> : null}
        {snapshot.placedAt ? (
          <>
            <TimeDisplay iso={snapshot.placedAt} format="datetime" className="tabular" />
            <span className="text-muted">
              <TimeDisplay iso={snapshot.placedAt} format="relative" />
            </span>
          </>
        ) : (
          <>
            <span>{copy.received}</span>
            <TimeDisplay iso={order.createdAt} format="datetime" className="tabular" />
            <span className="text-muted">
              <TimeDisplay iso={order.createdAt} format="relative" />
            </span>
          </>
        )}
      </div>

      <div className="order-header__top order-header__status-row">
        {statusPill ? (
          <StatusBadge tone={statusPill.tone} withDot>
            {statusPill.label}
          </StatusBadge>
        ) : (
          <span title={offerStock ? handledCopy.offerStockHint : undefined}>
            <StatusBadge tone={HEALTH_TONE[healthLevel]} withDot pulse={healthLevel === 'pending'}>
              {offerStock ? handledCopy.offerStockLabel : healthLabel(healthLevel, order.handledInOpenLinker)}
            </StatusBadge>
            {/* The title alone reaches no keyboard, touch or screen-reader user. */}
            {offerStock ? <span className="sr-only">{` - ${handledCopy.offerStockHint}`}</span> : null}
          </span>
        )}
        {/* #2310 — beside the health badge, never instead of it (ADR-059). */}
        <OrderPhaseOrWaitingBadge order={order} />
        {issuesCount > 0 && onShowIssues ? (
          <button type="button" className="order-header__issues" onClick={onShowIssues}>
            {interpolate(copy.allIssues, { count: issuesCount })}
          </button>
        ) : null}
        {/* #4526 - the phase badge already names the state; the raw channel status lives in Technical data. */}
        {methodLabel ? <span className="order-header__phase-note text-muted">{methodLabel}</span> : null}
        {unknownPayment !== null ? (
          <ClassifyPaymentPopover
            connectionId={order.sourceConnectionId}
            connectionName={channelName ?? ''}
            sourcePaymentMethod={unknownPayment}
            name={snapshot.sourcePaymentMethodLabel ?? unknownPayment}
            current={null}
            disabled={!canClassifyPayment}
            trigger={
              <button
                type="button"
                className="order-header__payment-unknown"
                title={paymentKindsCopy.orderUnknownWhy}
              >
                {paymentKindsCopy.orderUnknown}
                {canClassifyPayment ? <span>{paymentKindsCopy.orderClassify}</span> : null}
              </button>
            }
          />
        ) : null}
        <OrderEditedBadge
          edited={order.editedInOpenLinker}
          needsAttention={order.editsNeedAttention}
        />
        <OrderRefundStateBadge refundState={order.refundState} />
      </div>

      {deliveryFact || shipByFact ? (
        <div className="order-header__facts">
          {deliveryFact ? (
            <span className="order-header__fact">
              <svg className="order-header__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
              {deliveryFact}
            </span>
          ) : null}
          {shipByFact ? (
            <span className={`order-header__fact order-header__shipby order-header__shipby--${shipByFact.tone}`}>
              <svg className="order-header__icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              {copy.shipBy} <TimeDisplay iso={shipByFact.iso} format="datetime" className="tabular" />
            </span>
          ) : null}
        </div>
      ) : null}

      {tags}

      {/* #4526 - items and units are the pricing table's, right below; not repeated here. */}
      </div>
      <div className="order-header__aside">
        {snapshot.totals ? (
          <strong className="order-header__total tabular">
            <span className="order-header__currency">{snapshot.totals.currency}</span>{" "}
            {format.number(snapshot.totals.total, {
              minimumFractionDigits: minorUnitExponentFor(snapshot.totals.currency),
              maximumFractionDigits: minorUnitExponentFor(snapshot.totals.currency),
            })}
          </strong>
        ) : null}
        {snapshot.paymentStatus ? (
          <span className={`order-header__paid order-header__paid--${snapshot.paymentStatus}`}>
            {snapshot.paymentStatus === 'paid' ? <span aria-hidden="true">✓ </span> : null}
            {snapshot.paymentStatus === 'paid' && channelName
              ? interpolate(copy.paidOn, { channel: channelName })
              : paymentLabels[snapshot.paymentStatus]}
          </span>
        ) : null}
        {actions ? <div className="order-header__actions">{actions}</div> : null}
      </div>
      </div>
      {footer ? <div className="order-header__footer">{footer}</div> : null}
    </header>
  );
}
