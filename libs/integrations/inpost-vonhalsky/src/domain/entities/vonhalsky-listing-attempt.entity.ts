/**
 * InPost Von Halsky Listing Attempt Entity
 *
 * The newest attempt of OpenLinker to put one variant on sale at InPost. It is
 * written before the request leaves, because InPost has no idempotency key: an
 * attempt without `offerId` means that nobody knows whether an offer exists.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/entities
 */
import type { VonHalskyListingAttemptKind } from '../types/vonhalsky-listing-attempt.types';

export class VonHalskyListingAttempt {
  constructor(
    public readonly id: string,
    public readonly connectionId: string,
    /** The `externalId` of the offer, which is the OpenLinker variant id. */
    public readonly externalId: string,
    public readonly kind: VonHalskyListingAttemptKind,
    public readonly version: number,
    /** Null until InPost answered. */
    public readonly offerId: string | null,
    public readonly commandId: string | null,
    public readonly attemptedAt: Date,
  ) {}
}
