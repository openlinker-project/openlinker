/**
 * Buyer Blocklist Types (#3599)
 *
 * Mirrors the `/buyer-blocklist` DTOs.
 *
 * @module apps/web/src/features/customers/api
 */

export const BuyerBlocklistEntryTypeValues = [
  'email',
  'phone',
  'address',
  'tax-id',
  'buyer-account',
] as const;
export type BuyerBlocklistEntryType = (typeof BuyerBlocklistEntryTypeValues)[number];

export interface BuyerBlocklistEntry {
  id: string;
  type: BuyerBlocklistEntryType;
  /** Null when the installation does not store buyer data; show `valueHash`. */
  value: string | null;
  valueHash: string;
  /** Set for `buyer-account`: the channel the account belongs to. */
  connectionId: string | null;
  reason: string | null;
  addedByUsername: string;
  createdAt: string;
}

export interface BuyerBlocklistAddress {
  address1: string;
  postcode: string;
  city?: string;
  countryIso2: string;
}

export interface AddBuyerBlocklistEntryRequest {
  type: BuyerBlocklistEntryType;
  /** For `buyer-account`: the number of an order the buyer placed. */
  value?: string;
  address?: BuyerBlocklistAddress;
  reason?: string;
}

/** The buyer account behind an order number. */
export interface BuyerAccount {
  connectionId: string;
  account: string | null;
}
