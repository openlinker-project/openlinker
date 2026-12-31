/**
 * InPost Von Halsky Stock Write Repository Port
 *
 * Persistence of the expected quantity per offer. Every change after `expect`
 * names the version it is about, so a slow writer or reader can never settle a
 * quantity that a newer write has replaced.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/ports
 */
import type { VonHalskyStockWrite } from '../entities/vonhalsky-stock-write.entity';
import type {
  VonHalskyExpectedStock,
  VonHalskySentStock,
  VonHalskyStockOutcome,
} from '../types/vonhalsky-stock-write.types';

export interface VonHalskyStockWriteRepositoryPort {
  /**
   * Stores the expected quantity of each offer as `pending`, replacing any
   * older one. Call it before the write. Offer ids must be unique in one call.
   */
  expect(
    connectionId: string,
    expected: readonly VonHalskyExpectedStock[],
  ): Promise<VonHalskyStockWrite[]>;

  /** InPost accepted these writes. A replaced version is left alone. */
  markSent(sent: readonly VonHalskySentStock[]): Promise<void>;

  /** Settles pending writes. Returns the ids of the rows that this call settled. */
  settle(outcomes: readonly VonHalskyStockOutcome[]): Promise<string[]>;

  /** Pending writes of a connection, oldest first. */
  findPending(connectionId: string, limit: number): Promise<VonHalskyStockWrite[]>;
}
