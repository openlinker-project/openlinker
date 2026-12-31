/**
 * InPost Von Halsky Price Write Repository Port (#4764)
 *
 * Persistence of the expected price per offer. Every change after `expect`
 * names the version it is about, so a slow writer or reader can never settle a
 * price that a newer write has replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/ports
 */
import type { VonHalskyPriceWrite } from '../entities/vonhalsky-price-write.entity';
import type {
  VonHalskyExpectedPrice,
  VonHalskyPriceOutcome,
  VonHalskySentPrice,
} from '../types/vonhalsky-price-write.types';

export interface VonHalskyPriceWriteRepositoryPort {
  /**
   * Stores the expected price of each offer as `pending`, replacing any older
   * one. Call it before the write. Offer ids must be unique in one call.
   */
  expect(
    connectionId: string,
    expected: readonly VonHalskyExpectedPrice[],
  ): Promise<VonHalskyPriceWrite[]>;

  /** InPost accepted these writes. A replaced version is left alone. */
  markSent(sent: readonly VonHalskySentPrice[]): Promise<void>;

  /** Settles pending writes. Returns the ids of the rows that this call settled. */
  settle(outcomes: readonly VonHalskyPriceOutcome[]): Promise<string[]>;

  /** Pending writes of a connection, oldest first. */
  findPending(connectionId: string, limit: number): Promise<VonHalskyPriceWrite[]>;
}
