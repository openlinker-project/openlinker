/**
 * InPost Von Halsky Return Types
 *
 * The parts of a return that this plugin reads. The buyer's name, email, phone
 * and address are left out on purpose: OpenLinker has them on the order.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
import type { VonHalskyEventPosition } from './vonhalsky-event.types';
import type { VonHalskyMoney } from './vonhalsky-order.types';

/** `ACCEPTED` means that InPost also created the refund: it has no separate approval. */
export const VonHalskyReturnStatusValues = ['NEW', 'ACCEPTED', 'REJECTED'] as const;
export type VonHalskyReturnStatus = (typeof VonHalskyReturnStatusValues)[number];

export interface VonHalskyReturnedProduct {
  readonly offerId: string | null;
  readonly name: string | null;
  readonly quantity: number;
  readonly price: VonHalskyMoney | null;
  /** The reason for this product, when InPost states one per product. */
  readonly reason: string | null;
}

export interface VonHalskyReturn {
  readonly id: string;
  readonly orderId: string | null;
  /** The number that the Merchant Portal shows. */
  readonly displayId: string | null;
  /** Verbatim. InPost can add a status that this plugin does not know. */
  readonly status: string;
  readonly createdAt: string | null;
  /** The buyer's own words. */
  readonly description: string | null;
  /** Only the lists carry it. The detail of a return does not. */
  readonly reasonId: string | null;
  readonly reasonText: string | null;
  readonly products: readonly VonHalskyReturnedProduct[];
  readonly trackingNumber: string | null;
  readonly originalTrackingNumber: string | null;
  readonly returnMethod: string | null;
  readonly deliveredAt: string | null;
  readonly expiresAt: string | null;
  readonly refundId: string | null;
  /** Verbatim. */
  readonly refundPaymentStatus: string | null;
  readonly refundAmount: VonHalskyMoney | null;
}

/** What the return feed keeps in its cursor. */
export interface VonHalskyReturnFeedCursor {
  /** The newest `RETURN_CREATED` order event that the feed took. */
  readonly position: VonHalskyEventPosition;
  /** When the feed last read the whole list of returns that wait for a decision. */
  readonly listedAt: string;
}
