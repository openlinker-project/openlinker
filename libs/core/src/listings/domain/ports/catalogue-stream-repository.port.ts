/**
 * Catalogue Stream Repository Port (#4710)
 *
 * One row per (shop connection, variant) the stream has handled, plus the reads that
 * put the master catalogue next to it.
 *
 * @module libs/core/src/listings/domain/ports
 */
import type {
  CatalogueStreamCandidate,
  CatalogueStreamCounts,
  CatalogueStreamCursor,
  CatalogueStreamItem,
  CatalogueStreamRefusal,
  CatalogueStreamRefusalSummary,
} from '../types/catalogue-stream.types';

export interface CatalogueStreamScope {
  /** The shop that receives the products. */
  connectionId: string;
  /** The master whose products are walked. */
  masterConnectionId: string;
}

export interface CatalogueStreamItemKey {
  connectionId: string;
  variantId: string;
}

export interface CatalogueStreamRepositoryPort {
  /**
   * Live variants of the master, ordered by product and then variant, after `after`.
   * A keyset read: a variant added or removed during a pass moves no other variant.
   */
  listCandidates(
    scope: CatalogueStreamScope,
    after: CatalogueStreamCursor | null,
    limit: number
  ): Promise<CatalogueStreamCandidate[]>;

  /** Insert or replace the row of a variant. */
  saveItem(key: CatalogueStreamItemKey, item: CatalogueStreamItem): Promise<void>;

  /** Put back what the row held before `saveItem`: `null` removes it. */
  restoreItem(key: CatalogueStreamItemKey, previous: CatalogueStreamItem | null): Promise<void>;

  /** Publishes asked for since `since` that have no answer yet. */
  countUnanswered(connectionId: string, since: Date): Promise<number>;

  count(scope: CatalogueStreamScope): Promise<CatalogueStreamCounts>;

  /** One row per shop connection that refused something, over every connection. */
  summarizeRefusals(): Promise<CatalogueStreamRefusalSummary[]>;

  /** Newest first. */
  listRefusals(scope: CatalogueStreamScope, limit: number): Promise<CatalogueStreamRefusal[]>;

  /**
   * Mark every refused variant as changed, so the next pass sends it again. The row
   * stays: without it a variant that is already in the shop would be adopted, not sent.
   * Until then the variant counts as waiting, not as refused.
   * Returns how many.
   */
  markRefusedForResend(connectionId: string): Promise<number>;
}
