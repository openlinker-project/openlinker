/**
 * Buyer Blocklist Repository Port (#3597)
 *
 * @module libs/core/src/customers/domain/ports
 */
import type { BuyerBlocklistEntry } from '../entities/buyer-blocklist-entry.entity';
import type { BuyerBlocklistEntryType } from '../types/buyer-blocklist.types';

export type NewBuyerBlocklistEntry = Omit<BuyerBlocklistEntry, 'id' | 'createdAt'>;

export interface BuyerBlocklistRepositoryPort {
  /** Newest first. */
  findAll(): Promise<BuyerBlocklistEntry[]>;
  findByIds(ids: readonly string[]): Promise<BuyerBlocklistEntry[]>;
  findByHashes(hashes: readonly string[]): Promise<BuyerBlocklistEntry[]>;
  /** The entry types in use, so an empty list costs an order one small read. */
  findUsedTypes(): Promise<BuyerBlocklistEntryType[]>;
  /** @throws {DuplicateBuyerBlocklistEntryError} the value is already listed. */
  insert(entry: NewBuyerBlocklistEntry): Promise<BuyerBlocklistEntry>;
  /** Null `value` and `reason` of older entries; returns how many changed. */
  clearReadableBefore(addedBefore: Date): Promise<number>;
  /** `false` when there was nothing to delete. */
  delete(id: string): Promise<boolean>;
}
