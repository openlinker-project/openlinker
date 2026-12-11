/**
 * Unmatched Line Acceptance Repository Port (#4461)
 *
 * Persistence contract for {@link UnmatchedLineAcceptance}: one row per
 * `(internalOrderId, lineId)`. Rows are deleted, not soft-deleted, when the
 * operator undoes the decision: the order is then re-ingested and goes back to
 * `awaiting_mapping`, which is the record of the undo.
 *
 * @module libs/core/src/orders/domain/ports
 * @see {@link OrderUnmatchedLineAcceptanceRepository} for the TypeORM implementation
 */
import type { UnmatchedLineAcceptance } from '../types/unmatched-line-acceptance.types';

export interface UnmatchedLineAcceptanceRepositoryPort {
  findByOrderId(internalOrderId: string): Promise<UnmatchedLineAcceptance[]>;

  /** Insert or overwrite the rows for these lines. */
  upsertMany(rows: readonly UnmatchedLineAcceptance[]): Promise<void>;

  /** Delete every row of the order; returns how many were deleted. */
  deleteByOrderId(internalOrderId: string): Promise<number>;
}
