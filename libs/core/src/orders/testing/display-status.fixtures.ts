/**
 * Display Status Fixtures (#4662)
 *
 * One table for a rule written twice: `display-status.domain-service.ts` and its
 * SQL twin `display-status.sql.ts`. The unit spec runs every case through the
 * TypeScript, the int-spec seeds every case and asks Postgres. A case added here
 * is checked on both sides.
 *
 * @module libs/core/src/orders/testing
 */
import type { FulfillmentBlockReason } from '@openlinker/core/fulfillment';
import type { ShipmentDirection, ShipmentStatus } from '@openlinker/core/shipping';

import type {
  DisplayStatusKind,
  DisplayStatusReason,
  DoNotSendReason,
} from '../domain/types/display-status.types';
import type { FulfillmentRollupState } from '../domain/types/order-fulfillment.types';
import type { OrderRecordStatus } from '../domain/types/order-record.types';
import type { PaymentStatus } from '../domain/types/payment-status.types';

type Expected = readonly [DisplayStatusKind, DisplayStatusReason];

/** The instant every case is read at. */
export const DISPLAY_STATUS_NOW = new Date('2026-12-28T09:40:00.000Z');
/** Every seeded order's total. */
export const DISPLAY_STATUS_ORDER_TOTAL = 100;

export interface DisplayStatusOrderSeed {
  readonly cancelled?: true;
  readonly recordStatus?: OrderRecordStatus;
  readonly copyFailed?: true;
  readonly paymentStatus?: PaymentStatus;
  /** Sum of the refunds OpenLinker recorded. */
  readonly refunded?: number;
  readonly held?: true;
  readonly blockReason?: FulfillmentBlockReason;
  readonly openAmendment?: true;
  readonly fulfillmentState?: FulfillmentRollupState;
  /** `deliveryTime.to` as stored. */
  readonly deliverBy?: string;
  readonly placedDaysAgo?: number;
  readonly packStage?: 'to-pack' | 'packing' | 'packed';
  readonly channelShips?: true;
}

export interface DisplayStatusParcelSeed {
  readonly status: ShipmentStatus;
  readonly direction?: ShipmentDirection;
  readonly providerCode?: string;
  readonly errorMessage?: string;
  readonly secondParcel?: true;
  /** Index of the parcel this label replaces. */
  readonly replaces?: number;
  readonly superseded?: true;
  readonly expected: Expected;
  readonly doNotSend?: DoNotSendReason;
}

export interface DisplayStatusFixture {
  readonly name: string;
  readonly order?: DisplayStatusOrderSeed;
  /** Oldest first. */
  readonly parcels?: readonly DisplayStatusParcelSeed[];
  readonly expected: Expected;
}

const SENT_BACK = 'tracking.returned';
const PROBLEM = 'tracking.delivery-problem';
const REFUSED = 'api.http-422';
const LATE = '2026-12-28T09:39:59.000Z';
const DUE = '2026-12-28T09:40:01.000Z';

export const DISPLAY_STATUS_FIXTURES: readonly DisplayStatusFixture[] = [
  // --- order rule 1: cancelled ----------------------------------------------
  { name: 'cancelled, no label', order: { cancelled: true }, expected: ['off', 'cancelled'] },
  {
    name: 'cancelled with a label',
    order: { cancelled: true },
    parcels: [
      { status: 'generated', expected: ['off', 'cancelled-with-label'], doNotSend: 'cancelled' },
    ],
    expected: ['off', 'cancelled-with-label'],
  },
  {
    name: 'cancelled, parcel already on its way',
    order: { cancelled: true },
    parcels: [{ status: 'in-transit', expected: ['off', 'cancelled-in-transit'] }],
    expected: ['off', 'cancelled-in-transit'],
  },
  {
    name: 'cancelled, parcel sent back',
    order: { cancelled: true },
    parcels: [
      { status: 'failed', providerCode: SENT_BACK, expected: ['off', 'sent-back-stopped'] },
    ],
    expected: ['off', 'sent-back-stopped'],
  },
  {
    name: 'cancelled after it was delivered',
    order: { cancelled: true },
    parcels: [{ status: 'delivered', expected: ['done', 'delivered'] }],
    expected: ['off', 'cancelled'],
  },
  {
    name: 'cancelled wins over a deleted product and a refused label',
    order: { cancelled: true, recordStatus: 'source_deleted' },
    parcels: [
      {
        status: 'failed',
        providerCode: REFUSED,
        errorMessage: 'no',
        expected: ['off', 'cancelled'],
        doNotSend: 'cancelled',
      },
    ],
    expected: ['off', 'cancelled'],
  },

  // --- order rules 2 and 3: the product -------------------------------------
  {
    name: 'product deleted in the shop',
    order: { recordStatus: 'source_deleted' },
    expected: ['bad', 'product-deleted'],
  },
  {
    name: 'product not matched, even with a parcel on its way',
    order: { recordStatus: 'awaiting_mapping' },
    parcels: [{ status: 'in-transit', expected: ['sent', 'in-transit'] }],
    expected: ['bad', 'product-unmatched'],
  },

  // --- order rule 4: the parcel is in trouble -------------------------------
  {
    name: 'refused label with a carrier text',
    parcels: [
      {
        status: 'failed',
        providerCode: REFUSED,
        errorMessage: 'parcels[0].weight: too_heavy',
        expected: ['bad', 'label-refused'],
      },
    ],
    expected: ['bad', 'label-refused'],
  },
  {
    name: 'refused label because of the recipient',
    parcels: [
      {
        status: 'failed',
        providerCode: REFUSED,
        errorMessage: 'receiver.phone: invalid',
        expected: ['bad', 'label-refused-recipient'],
      },
    ],
    expected: ['bad', 'label-refused-recipient'],
  },
  {
    name: 'refused label with no text',
    parcels: [
      { status: 'failed', providerCode: REFUSED, expected: ['bad', 'label-refused-no-text'] },
    ],
    expected: ['bad', 'label-refused-no-text'],
  },
  {
    name: 'carrier outage: the label may exist',
    parcels: [
      {
        status: 'failed',
        providerCode: 'api.http-503',
        errorMessage: 'Service unavailable',
        expected: ['bad', 'label-in-doubt'],
      },
    ],
    expected: ['bad', 'label-in-doubt'],
  },
  {
    name: 'lost connection: the label may exist',
    parcels: [
      { status: 'failed', errorMessage: 'socket hang up', expected: ['bad', 'label-in-doubt'] },
    ],
    expected: ['bad', 'label-in-doubt'],
  },
  {
    name: 'carrier reports a delivery problem',
    parcels: [
      { status: 'in-transit', providerCode: PROBLEM, expected: ['bad', 'delivery-problem'] },
    ],
    expected: ['bad', 'delivery-problem'],
  },
  {
    name: 'carrier sent the parcel back',
    parcels: [{ status: 'failed', providerCode: SENT_BACK, expected: ['bad', 'sent-back'] }],
    expected: ['bad', 'sent-back'],
  },
  {
    name: 'sent back and refunded',
    order: { paymentStatus: 'refunded' },
    parcels: [
      { status: 'failed', providerCode: SENT_BACK, expected: ['bad', 'sent-back-stopped'] },
    ],
    expected: ['bad', 'sent-back-stopped'],
  },
  {
    name: 'refunded while on its way',
    order: { paymentStatus: 'refunded' },
    parcels: [{ status: 'dispatched', expected: ['bad', 'refunded-in-transit'] }],
    expected: ['bad', 'refunded-in-transit'],
  },
  {
    name: 'one second past the delivery deadline',
    order: { deliverBy: LATE },
    parcels: [{ status: 'in-transit', expected: ['bad', 'past-deadline'] }],
    expected: ['bad', 'past-deadline'],
  },
  {
    name: 'one second before the delivery deadline',
    order: { deliverBy: DUE },
    parcels: [{ status: 'in-transit', expected: ['sent', 'in-transit'] }],
    expected: ['sent', 'in-transit'],
  },
  {
    name: 'handed over and past the deadline',
    order: { deliverBy: LATE },
    parcels: [{ status: 'dispatched', expected: ['bad', 'past-deadline'] }],
    expected: ['bad', 'past-deadline'],
  },
  {
    name: 'delivered late is delivered',
    order: { deliverBy: LATE },
    parcels: [{ status: 'delivered', expected: ['done', 'delivered'] }],
    expected: ['done', 'delivered'],
  },
  {
    name: 'a deadline without a time counts to the end of the day',
    order: { deliverBy: '2026-12-28' },
    parcels: [{ status: 'in-transit', expected: ['sent', 'in-transit'] }],
    expected: ['sent', 'in-transit'],
  },
  {
    name: 'a deadline without a time, the day after',
    order: { deliverBy: '2026-12-27' },
    parcels: [{ status: 'in-transit', expected: ['bad', 'past-deadline'] }],
    expected: ['bad', 'past-deadline'],
  },
  {
    name: 'a label that did not leave is never late',
    order: { deliverBy: LATE },
    parcels: [{ status: 'generated', expected: ['todo', 'label-ready'] }],
    expected: ['todo', 'label-ready'],
  },

  // --- order rule 5: the copy to the shop -----------------------------------
  {
    name: 'copy to the shop failed',
    order: { copyFailed: true },
    expected: ['bad', 'copy-failed'],
  },
  {
    name: 'copy to the shop failed, parcel already left',
    order: { copyFailed: true },
    parcels: [{ status: 'dispatched', expected: ['sent', 'handed-over'] }],
    expected: ['bad', 'copy-failed-sent'],
  },

  // --- order rule 6: the parcel has left ------------------------------------
  {
    name: 'handed over',
    parcels: [{ status: 'dispatched', expected: ['sent', 'handed-over'] }],
    expected: ['sent', 'handed-over'],
  },
  {
    name: 'on its way although the order is held and unpaid',
    order: { held: true, paymentStatus: 'awaiting' },
    parcels: [{ status: 'in-transit', expected: ['sent', 'in-transit'] }],
    expected: ['sent', 'in-transit'],
  },
  {
    name: 'delivered',
    parcels: [{ status: 'delivered', expected: ['done', 'delivered'] }],
    expected: ['done', 'delivered'],
  },

  // --- order rule 7: refunded, held, unpaid ---------------------------------
  {
    name: 'refunded by the channel, no label',
    order: { paymentStatus: 'refunded' },
    expected: ['hold', 'refunded'],
  },
  {
    name: 'fully refunded in OpenLinker, with a label',
    order: { paymentStatus: 'paid', refunded: 100 },
    parcels: [
      { status: 'generated', expected: ['hold', 'refunded-with-label'], doNotSend: 'refunded' },
    ],
    expected: ['hold', 'refunded-with-label'],
  },
  {
    name: 'a partial refund does not stop the parcel',
    order: { paymentStatus: 'paid', refunded: 99.99 },
    parcels: [{ status: 'generated', expected: ['todo', 'label-ready'] }],
    expected: ['todo', 'label-ready'],
  },
  { name: 'held, no label', order: { held: true }, expected: ['hold', 'held'] },
  {
    name: 'held with a label that hides the hold from the phase',
    order: { held: true, fulfillmentState: 'dispatched' },
    parcels: [{ status: 'generated', expected: ['hold', 'held-with-label'], doNotSend: 'held' }],
    expected: ['hold', 'held-with-label'],
  },
  {
    name: 'held with a refused label',
    order: { held: true },
    parcels: [
      {
        status: 'failed',
        providerCode: REFUSED,
        errorMessage: 'no',
        expected: ['hold', 'held'],
        doNotSend: 'held',
      },
    ],
    expected: ['hold', 'held'],
  },
  {
    name: 'held, but the label may exist',
    order: { held: true },
    parcels: [
      {
        status: 'failed',
        providerCode: 'api.http-503',
        errorMessage: 'Service unavailable',
        expected: ['bad', 'label-in-doubt'],
        doNotSend: 'held',
      },
    ],
    expected: ['bad', 'label-in-doubt'],
  },
  {
    name: 'not paid, and the carrier was too busy to answer',
    order: { paymentStatus: 'awaiting', placedDaysAgo: 3 },
    parcels: [
      {
        status: 'failed',
        providerCode: 'api.http-429',
        errorMessage: 'Too many requests',
        expected: ['bad', 'label-in-doubt'],
        doNotSend: 'unpaid',
      },
    ],
    expected: ['bad', 'label-in-doubt'],
  },
  {
    name: 'refunded, and the connection was lost',
    order: { paymentStatus: 'refunded' },
    parcels: [
      {
        status: 'failed',
        errorMessage: 'socket hang up',
        expected: ['bad', 'label-in-doubt'],
        doNotSend: 'refunded',
      },
    ],
    expected: ['bad', 'label-in-doubt'],
  },
  {
    name: 'cancelled, and the label may exist',
    order: { cancelled: true },
    parcels: [
      {
        status: 'failed',
        errorMessage: 'socket hang up',
        expected: ['off', 'cancelled'],
        doNotSend: 'cancelled',
      },
    ],
    expected: ['off', 'cancelled'],
  },
  {
    name: 'held, and a replaced label that may exist',
    order: { held: true },
    parcels: [
      {
        status: 'failed',
        errorMessage: 'socket hang up',
        superseded: true,
        expected: ['off', 'superseded'],
        doNotSend: 'superseded',
      },
      {
        status: 'generated',
        replaces: 0,
        expected: ['hold', 'held-with-label'],
        doNotSend: 'held',
      },
    ],
    expected: ['hold', 'held-with-label'],
  },
  {
    name: 'refunded wins over held and unpaid',
    order: { held: true, paymentStatus: 'refunded' },
    expected: ['hold', 'refunded'],
  },
  {
    name: 'not paid',
    order: { paymentStatus: 'awaiting', placedDaysAgo: 2 },
    expected: ['hold', 'unpaid'],
  },
  {
    name: 'not paid for three days',
    order: { paymentStatus: 'awaiting', placedDaysAgo: 3 },
    parcels: [{ status: 'draft', expected: ['hold', 'unpaid'], doNotSend: 'unpaid' }],
    expected: ['hold', 'unpaid-overdue'],
  },
  {
    name: 'cash on delivery does not stop the parcel',
    order: { paymentStatus: 'cod' },
    expected: ['todo', 'no-label'],
  },
  {
    name: 'an unknown payment does not stop the parcel',
    parcels: [{ status: 'draft', expected: ['todo', 'no-label'] }],
    expected: ['todo', 'no-label'],
  },

  // --- order rule 8: routing ------------------------------------------------
  {
    name: 'no shipping address',
    order: { blockReason: 'routing-no-shipping-address' },
    expected: ['hold', 'routing-no-shipping-address'],
  },
  {
    name: 'nowhere to ship from',
    order: { blockReason: 'routing-refused' },
    expected: ['hold', 'routing-refused'],
  },
  {
    name: 'routing failed',
    order: { blockReason: 'routing-failed' },
    expected: ['hold', 'routing-failed'],
  },
  {
    name: 'routing not settled yet',
    order: { blockReason: 'routing-in-doubt' },
    expected: ['hold', 'routing-other'],
  },

  // --- order rule 9: being edited -------------------------------------------
  { name: 'being edited', order: { openAmendment: true }, expected: ['hold', 'amending'] },
  {
    name: 'being edited after a label was bought is not the editing phase',
    order: { openAmendment: true, fulfillmentState: 'dispatched' },
    parcels: [{ status: 'generated', expected: ['todo', 'label-ready'] }],
    expected: ['todo', 'label-ready'],
  },

  // --- order rule 10: the rest ----------------------------------------------
  { name: 'nothing done yet', expected: ['todo', 'no-label'] },
  {
    name: 'only a label is not sent',
    order: { fulfillmentState: 'dispatched' },
    parcels: [{ status: 'generated', expected: ['todo', 'label-ready'] }],
    expected: ['todo', 'label-ready'],
  },
  { name: 'waits for packing', order: { packStage: 'to-pack' }, expected: ['todo', 'to-pack'] },
  { name: 'being packed', order: { packStage: 'packing' }, expected: ['todo', 'packing'] },
  {
    name: 'packed without a label',
    order: { packStage: 'packed' },
    expected: ['todo', 'packed-no-label'],
  },
  {
    name: 'packed with a label',
    order: { packStage: 'packed' },
    parcels: [{ status: 'generated', expected: ['todo', 'label-ready'] }],
    expected: ['todo', 'packed-label-ready'],
  },
  {
    name: 'the channel ships it',
    order: { channelShips: true },
    expected: ['todo', 'channel-ships'],
  },

  // --- the return label -----------------------------------------------------
  {
    name: 'delivered, return label ready',
    order: { paymentStatus: 'refunded' },
    parcels: [
      { status: 'delivered', expected: ['done', 'delivered'] },
      { status: 'generated', direction: 'return', expected: ['todo', 'return-label-ready'] },
    ],
    expected: ['done', 'delivered'],
  },
  {
    name: 'delivered, return on its way and past the delivery deadline',
    order: { deliverBy: LATE },
    parcels: [
      { status: 'delivered', expected: ['done', 'delivered'] },
      { status: 'in-transit', direction: 'return', expected: ['sent', 'return-in-transit'] },
    ],
    expected: ['done', 'delivered'],
  },
  {
    name: 'delivered, return delivered, refused and cancelled return labels',
    order: { cancelled: true },
    parcels: [
      { status: 'delivered', expected: ['done', 'delivered'] },
      { status: 'delivered', direction: 'return', expected: ['done', 'delivered'] },
      {
        status: 'failed',
        direction: 'return',
        providerCode: REFUSED,
        expected: ['bad', 'label-refused-no-text'],
      },
      { status: 'cancelled', direction: 'return', expected: ['off', 'cancelled'] },
    ],
    expected: ['off', 'cancelled'],
  },

  // --- which parcel speaks for the order ------------------------------------
  {
    name: 'sent, second parcel cancelled',
    parcels: [
      { status: 'dispatched', expected: ['sent', 'handed-over'] },
      { status: 'cancelled', secondParcel: true, expected: ['off', 'cancelled'] },
    ],
    expected: ['sent', 'handed-over'],
  },
  {
    name: 'sent, second parcel has only a label',
    parcels: [
      { status: 'dispatched', expected: ['sent', 'handed-over'] },
      { status: 'generated', secondParcel: true, expected: ['todo', 'label-ready'] },
    ],
    expected: ['todo', 'label-ready'],
  },
  {
    name: 'sent, second parcel has only a label, order held',
    order: { held: true },
    parcels: [
      { status: 'dispatched', expected: ['sent', 'handed-over'] },
      {
        status: 'generated',
        secondParcel: true,
        expected: ['hold', 'held-with-label'],
        doNotSend: 'held',
      },
    ],
    expected: ['hold', 'held-with-label'],
  },
  {
    name: 'delivered, second parcel on its way',
    parcels: [
      { status: 'delivered', expected: ['done', 'delivered'] },
      { status: 'in-transit', secondParcel: true, expected: ['sent', 'in-transit'] },
    ],
    expected: ['sent', 'in-transit'],
  },
  {
    name: 'delivered, second parcel refused',
    parcels: [
      { status: 'delivered', expected: ['done', 'delivered'] },
      {
        status: 'failed',
        providerCode: REFUSED,
        secondParcel: true,
        expected: ['bad', 'label-refused-no-text'],
      },
    ],
    expected: ['bad', 'label-refused-no-text'],
  },
  {
    name: 'second parcel replaced by a new label',
    parcels: [
      { status: 'dispatched', expected: ['sent', 'handed-over'] },
      { status: 'cancelled', secondParcel: true, expected: ['off', 'cancelled'] },
      {
        status: 'dispatched',
        secondParcel: true,
        replaces: 1,
        expected: ['sent', 'handed-over'],
      },
    ],
    expected: ['sent', 'handed-over'],
  },
  {
    name: 'sent back, new label',
    parcels: [
      { status: 'failed', providerCode: SENT_BACK, expected: ['bad', 'sent-back'] },
      { status: 'generated', expected: ['todo', 'label-ready'] },
    ],
    expected: ['todo', 'label-ready'],
  },
  {
    name: 'sent back, new label cancelled',
    parcels: [
      { status: 'failed', providerCode: SENT_BACK, expected: ['bad', 'sent-back'] },
      { status: 'cancelled', expected: ['off', 'cancelled'] },
    ],
    expected: ['bad', 'sent-back'],
  },
  {
    name: 'only parcel cancelled, order alive',
    parcels: [{ status: 'cancelled', expected: ['off', 'cancelled'] }],
    expected: ['todo', 'label-cancelled'],
  },
  {
    name: 'label replaced by a newer one',
    parcels: [
      {
        status: 'generated',
        superseded: true,
        expected: ['off', 'superseded'],
        doNotSend: 'superseded',
      },
      { status: 'generated', replaces: 0, expected: ['todo', 'label-ready'] },
    ],
    expected: ['todo', 'label-ready'],
  },
  {
    name: 'label replaced by a newer one, order held',
    order: { held: true },
    parcels: [
      {
        status: 'generated',
        superseded: true,
        expected: ['off', 'superseded'],
        doNotSend: 'superseded',
      },
      {
        status: 'generated',
        replaces: 0,
        expected: ['hold', 'held-with-label'],
        doNotSend: 'held',
      },
    ],
    expected: ['hold', 'held-with-label'],
  },
];
