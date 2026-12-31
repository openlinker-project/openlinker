/**
 * InPost Von Halsky Listing Attempt Repository Port
 *
 * One row per (connection, variant). `claim` is the only way to start an
 * attempt, and at most one of two concurrent callers gets it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/ports
 */
import type { VonHalskyListingAttempt } from '../entities/vonhalsky-listing-attempt.entity';
import type {
  VonHalskyListingAttemptClaim,
  VonHalskyListingAttemptRef,
} from '../types/vonhalsky-listing-attempt.types';

export interface VonHalskyListingAttemptRepositoryPort {
  find(connectionId: string, externalId: string): Promise<VonHalskyListingAttempt | null>;
  findByOffer(connectionId: string, offerId: string): Promise<VonHalskyListingAttempt | null>;
  /** Null when another attempt started since the caller looked. */
  claim(claim: VonHalskyListingAttemptClaim): Promise<VonHalskyListingAttemptRef | null>;
  /** InPost answered. A replaced attempt is not changed. */
  recordAnswer(
    ref: VonHalskyListingAttemptRef,
    answer: { readonly offerId: string; readonly commandId: string | null },
  ): Promise<void>;
  /** InPost certainly did nothing, so the variant can be tried again at once. */
  release(ref: VonHalskyListingAttemptRef): Promise<void>;
}
