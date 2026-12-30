/**
 * Buyer Blocklist Service Interface (#3597)
 *
 * @module libs/core/src/customers/application/interfaces
 */
import type { BuyerBlocklistEntry } from '../../domain/entities/buyer-blocklist-entry.entity';
import type {
  AddBuyerBlocklistEntryInput,
  BuyerBlocklistActor,
  BuyerBlocklistCandidate,
  BuyerBlocklistHit,
} from '../../domain/types/buyer-blocklist.types';

export interface IBuyerBlocklistService {
  /** Newest first. `value` is null on an installation that stores no buyer data. */
  list(): Promise<BuyerBlocklistEntry[]>;

  /** The entries still on the list, by id; used to show what a hit matched. */
  findByIds(ids: readonly string[]): Promise<BuyerBlocklistEntry[]>;

  /**
   * The account id the channel knows this buyer by; `null` when it is known but
   * this installation stores no buyer data.
   *
   * @throws {BuyerAccountUnknownError} the channel reports no account.
   */
  findBuyerAccount(buyer: {
    internalCustomerId: string;
    connectionId: string;
  }): Promise<string | null>;

  /**
   * @throws {InvalidBuyerBlocklistValueError} nothing in the value to compare by.
   * @throws {BuyerAccountUnknownError} the channel reports no account for this buyer.
   * @throws {DuplicateBuyerBlocklistEntryError} already on the list.
   */
  add(
    input: AddBuyerBlocklistEntryInput,
    reason: string | null,
    actor: BuyerBlocklistActor
  ): Promise<BuyerBlocklistEntry>;

  /** @throws {BuyerBlocklistEntryNotFoundError} */
  remove(id: string): Promise<void>;

  /**
   * Drop the readable value and the reason of entries added before this moment
   * (buyer-data retention). The entry stays and keeps matching by its hash.
   */
  clearReadableBefore(addedBefore: Date): Promise<number>;

  /**
   * Which entries an incoming order matches; empty when none. A read failure
   * PROPAGATES: letting an unchecked order through is the worse outcome.
   */
  match(candidate: BuyerBlocklistCandidate): Promise<BuyerBlocklistHit[]>;
}
