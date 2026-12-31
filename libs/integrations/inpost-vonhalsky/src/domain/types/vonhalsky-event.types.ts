/**
 * InPost Von Halsky Event Types
 *
 * One event of an InPost event stream. InPost has one stream for offers and one
 * for orders. Both list the newest event first and keep an event for 72 hours.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/** The offer event types that InPost documents. */
export const VonHalskyOfferEventTypeValues = [
  'CREATED',
  'REJECTED',
  'REOPENED',
  'CLOSED',
  'PUBLISHED',
  'VALIDATION_FAILED',
  'SOLDOUT',
  'UPDATED',
] as const;

/** After these offer events the offer cannot sell, so OpenLinker does not link it. */
export const VonHalskyUnlinkableOfferEventTypeValues = ['CLOSED', 'REJECTED'] as const;

export interface VonHalskyEvent {
  readonly id: string;
  /** The id of the offer or of the order. */
  readonly subjectId: string;
  /** The seller's own reference of an offer. An order event has none. */
  readonly subjectExternalId: string | null;
  /** Verbatim. InPost can add a type that this plugin does not know. */
  readonly type: string;
  /** Null when InPost sent no usable time. */
  readonly occurredAt: string | null;
}

/** The newest event that a feed took, as a cursor holds it. */
export interface VonHalskyEventPosition {
  /** The time of that event, or of the last check that found nothing new. */
  readonly at: string;
  /** Null after a check of an empty stream. */
  readonly eventId: string | null;
}
