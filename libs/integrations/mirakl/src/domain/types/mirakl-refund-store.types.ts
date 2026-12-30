/**
 * Mirakl Refund Store Types
 *
 * What OpenLinker remembers about a refund it sends through OR28, because
 * Mirakl takes no idempotency key and keeps no note of its own.
 *
 * @module libs/integrations/mirakl/src/domain/types
 */

/** The stored state of one refund key. */
export type MiraklRefundAttempt =
  | { readonly state: 'sending' }
  | { readonly state: 'sent'; readonly providerRefundId: string | null };

/** The answer to a claim: this call owns the key, or the stored state of it. */
export type MiraklRefundAttemptClaim = { readonly state: 'claimed' } | MiraklRefundAttempt;
