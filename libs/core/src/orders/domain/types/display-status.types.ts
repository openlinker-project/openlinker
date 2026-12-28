/**
 * Display Status Types (#4661)
 *
 * The one status an operator reads for an order and for a shipment: one of six
 * kinds plus a reason code. The server decides both; a client only picks words.
 *
 * `fulfillmentState` is NOT the source of `sent`: it reads `dispatched` for a
 * parcel that only has a label.
 *
 * @module libs/core/src/orders/domain/types
 * @see deriveOrderDisplayStatus and readParcelDisplayStatus for the rule
 */
import type { ShipmentDirection, ShipmentStatus, TrackingException } from '@openlinker/core/shipping';
import type { FulfillmentBlockReason } from '@openlinker/core/fulfillment';

import type { FulfillmentRollupState } from './order-fulfillment.types';
import type { OrderRecordStatus } from './order-record.types';

/** In the order the filter shows them. Not a precedence. */
export const DisplayStatusKindValues = ['todo', 'hold', 'bad', 'sent', 'done', 'off'] as const;
export type DisplayStatusKind = (typeof DisplayStatusKindValues)[number];

export const DisplayStatusReasonValues = [
  // todo
  'no-label',
  'label-ready',
  'to-pack',
  'packing',
  'packed-label-ready',
  'packed-no-label',
  'label-cancelled',
  'channel-ships',
  'return-label-ready',
  // hold
  'unpaid',
  'unpaid-overdue',
  'refunded',
  'refunded-with-label',
  'held',
  'held-with-label',
  'routing-no-shipping-address',
  'routing-refused',
  'routing-failed',
  'routing-other',
  'amending',
  // bad
  'past-deadline',
  'delivery-problem',
  'sent-back',
  'sent-back-stopped',
  'refunded-in-transit',
  'label-in-doubt',
  'label-refused-recipient',
  'label-refused',
  'label-refused-no-text',
  'product-deleted',
  'product-unmatched',
  'copy-failed',
  'copy-failed-sent',
  // sent
  'handed-over',
  'in-transit',
  'return-in-transit',
  'parcel-unread',
  // done
  'delivered',
  // off
  'cancelled',
  'cancelled-with-label',
  'cancelled-in-transit',
  'superseded',
] as const;
export type DisplayStatusReason = (typeof DisplayStatusReasonValues)[number];

export interface DisplayStatus {
  readonly kind: DisplayStatusKind;
  readonly reason: DisplayStatusReason;
}

/** Why the ORDER says its parcel must not leave. Precedence order. */
export const OrderStopReasonValues = ['cancelled', 'refunded', 'held', 'unpaid'] as const;
export type OrderStopReason = (typeof OrderStopReasonValues)[number];

/** Why a PARCEL that has not left must not be handed over. */
export const DoNotSendReasonValues = [...OrderStopReasonValues, 'superseded'] as const;
export type DoNotSendReason = (typeof DoNotSendReasonValues)[number];

/** What an order tells the parcel rule: its stop and the channel's delivery deadline. */
export interface OrderParcelContext {
  readonly stop: OrderStopReason | null;
  readonly deliverBy: Date | null;
}

/** Plain facts of one shipment. Built by the shipping context, which owns the carrier vocabulary. */
export interface ParcelFacts {
  readonly id: string;
  readonly status: ShipmentStatus;
  readonly direction: ShipmentDirection;
  readonly exception: TrackingException | null;
  /** A failed label the carrier did not clearly refuse: it may exist and be paid for. */
  readonly labelInDoubt: boolean;
  readonly errorMessage: string | null;
  readonly superseded: boolean;
  readonly secondParcel: boolean;
  readonly replacesShipmentId: string | null;
  readonly createdAt: Date;
}

/** The order's own facts the rule reads, beside its {@link OrderParcelContext}. */
export interface OrderDisplayFacts extends OrderParcelContext {
  readonly recordStatus: OrderRecordStatus;
  /** A destination copy failed. */
  readonly copyFailed: boolean;
  readonly placedAt: Date | null;
  readonly fulfillmentBlockReason: FulfillmentBlockReason | null;
  /** The `amending` lifecycle phase. */
  readonly amending: boolean;
  readonly fulfillmentState: FulfillmentRollupState | null;
  /** The sales channel ships this order itself (`omp_fulfilled`). */
  readonly channelShips: boolean;
  readonly packStage: 'to-pack' | 'packing' | 'packed' | null;
}
