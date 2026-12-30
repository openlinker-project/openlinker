/**
 * InPost Von Halsky Claim Types
 *
 * The parts of a claim that this plugin reads. The claimant's name, email, phone
 * and address are left out on purpose, and so are the links to the attachments,
 * because they open without a login.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */
import type { VonHalskyMoney } from './vonhalsky-order.types';
import type { VonHalskyReturnedProduct } from './vonhalsky-return.types';

/** InPost allows one decision. After it the claim is `APPROVED` or `REJECTED` for good. */
export const VonHalskyClaimStateValues = ['NEW', 'APPROVED', 'REJECTED'] as const;
export type VonHalskyClaimState = (typeof VonHalskyClaimStateValues)[number];

/** What the buyer asks for. It decides which call can accept the claim. */
export const VonHalskyResolutionValues = [
  'REFUND',
  'PARTIAL_REFUND',
  'REPAIR',
  'REPLACEMENT',
] as const;
export type VonHalskyResolution = (typeof VonHalskyResolutionValues)[number];

/** A claim cannot be read without its order. */
export interface VonHalskyClaimKey {
  readonly orderId: string;
  readonly claimId: string;
}

export interface VonHalskyClaimHead extends VonHalskyClaimKey {
  readonly createdAt: string | null;
}

export interface VonHalskyClaim extends VonHalskyClaimHead {
  /** The number that the Merchant Portal shows. */
  readonly displayId: string | null;
  /** Verbatim. InPost can add a state that this plugin does not know. */
  readonly state: string;
  /** Null for a wish that this plugin does not know. */
  readonly resolution: VonHalskyResolution | null;
  readonly decisionDueAt: string | null;
  readonly typeText: string | null;
  /** The buyer's own words. */
  readonly description: string | null;
  readonly products: readonly VonHalskyReturnedProduct[];
  /** What the claim is worth. A full refund pays this. */
  readonly value: VonHalskyMoney | null;
  readonly refundId: string | null;
}
