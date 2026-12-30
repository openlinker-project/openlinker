/**
 * InPost Von Halsky Listing Attempt Types
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

/** What OpenLinker asked InPost to do: make a new offer, or reopen a closed one. */
export const VonHalskyListingAttemptKindValues = ['create', 'reopen'] as const;
export type VonHalskyListingAttemptKind = (typeof VonHalskyListingAttemptKindValues)[number];

/** Names one exact attempt. A newer attempt for the same variant raises `version`. */
export interface VonHalskyListingAttemptRef {
  readonly id: string;
  readonly version: number;
}

export interface VonHalskyListingAttemptClaim {
  readonly connectionId: string;
  readonly externalId: string;
  readonly kind: VonHalskyListingAttemptKind;
  /** The attempt that the caller looked at, or null when it saw none. */
  readonly replaces: VonHalskyListingAttemptRef | null;
}
