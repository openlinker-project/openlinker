/**
 * Display status types (#4661)
 *
 * The status of an order or a parcel as the API answers it: a kind (the word)
 * and a reason (the sentence). The rule lives in core
 * (`display-status.domain-service.ts`); the browser only picks the words. The
 * lists mirror `display-status.types.ts` there, held equal by
 * `scripts/check-display-status-mirror.mjs`.
 *
 * @module apps/web/src/features/shipments/api
 */

/** In the order the filters show them. */
export const DISPLAY_STATUS_KIND_VALUES = [
  'todo',
  'hold',
  'bad',
  'sent',
  'done',
  'off',
] as const;
export type DisplayStatusKind = (typeof DISPLAY_STATUS_KIND_VALUES)[number];

export const DISPLAY_STATUS_REASON_VALUES = [
  'no-label',
  'label-ready',
  'to-pack',
  'packing',
  'packed-label-ready',
  'packed-no-label',
  'label-cancelled',
  'channel-ships',
  'return-label-ready',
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
  'handed-over',
  'in-transit',
  'return-in-transit',
  'parcel-unread',
  'delivered',
  'cancelled',
  'cancelled-with-label',
  'cancelled-in-transit',
  'superseded',
] as const;
export type DisplayStatusReason = (typeof DISPLAY_STATUS_REASON_VALUES)[number];

/** Why a parcel that has not left must stay. */
export const DO_NOT_SEND_REASON_VALUES = [
  'cancelled',
  'refunded',
  'held',
  'unpaid',
  'superseded',
] as const;
export type DoNotSendReason = (typeof DO_NOT_SEND_REASON_VALUES)[number];

export interface DisplayStatus {
  kind: DisplayStatusKind;
  reason: DisplayStatusReason;
}

/** What the details panel reads from a parcel: a shipment row or an order's newest one. */
export interface DisplayParcel {
  trackingNumber: string | null;
  carrier: string | null;
  dispatchedAt: string | null;
  /** Until when the sales channel promised the delivery. */
  deliverBy?: string | null;
  /** The carrier's own words; `null` for a reader who may not see them. */
  errorMessage: string | null;
}
