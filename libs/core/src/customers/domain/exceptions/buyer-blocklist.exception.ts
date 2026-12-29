/**
 * Buyer Blocklist Exceptions (#3597)
 *
 * @module libs/core/src/customers/domain/exceptions
 */
import type { BuyerBlocklistEntryType } from '../types/buyer-blocklist.types';

export class DuplicateBuyerBlocklistEntryError extends Error {
  constructor(public readonly existingAddedAt: Date | null) {
    super('This value is already on the buyer blocklist');
    this.name = 'DuplicateBuyerBlocklistEntryError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The value has too little in it to compare orders with. */
export class InvalidBuyerBlocklistValueError extends Error {
  constructor(public readonly type: BuyerBlocklistEntryType) {
    super(`The value given for a blocklist entry of type ${type} is not usable`);
    this.name = 'InvalidBuyerBlocklistValueError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The channel never told OpenLinker which account placed the order. */
export class BuyerAccountUnknownError extends Error {
  constructor(public readonly connectionId: string) {
    super(`Connection ${connectionId} did not report a buyer account for this order`);
    this.name = 'BuyerAccountUnknownError';
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BuyerBlocklistEntryNotFoundError extends Error {
  constructor(public readonly entryId: string) {
    super(`Buyer blocklist entry not found: ${entryId}`);
    this.name = 'BuyerBlocklistEntryNotFoundError';
    Error.captureStackTrace(this, this.constructor);
  }
}
