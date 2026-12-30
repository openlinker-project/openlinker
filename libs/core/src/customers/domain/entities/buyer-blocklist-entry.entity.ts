/**
 * Buyer Blocklist Entry (#3597)
 *
 * One value whose orders are held for a person to check. `valueHash` is what
 * orders are compared with; `value` exists only so an operator can read the
 * list, and is `null` on an installation that does not store buyer data. Value
 * and reason are both cleared once the buyer-data erase period passes.
 *
 * @module libs/core/src/customers/domain/entities
 */
import type { BuyerBlocklistEntryType } from '../types/buyer-blocklist.types';

export class BuyerBlocklistEntry {
  constructor(
    public readonly id: string,
    public readonly type: BuyerBlocklistEntryType,
    public readonly valueHash: string,
    public readonly value: string | null,
    /** Set only for `buyer-account`: an account exists in one channel. */
    public readonly connectionId: string | null,
    public readonly reason: string | null,
    public readonly addedByUserId: string,
    /** Frozen, so an entry stays attributed after the account is gone. */
    public readonly addedByUsername: string,
    public readonly createdAt: Date
  ) {}
}
