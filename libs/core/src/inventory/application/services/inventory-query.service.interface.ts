/**
 * Inventory Query Service Interface
 *
 * Defines the contract for cross-aggregate inventory read operations that
 * compose canonical inventory items with master-catalog product details.
 * Implemented by InventoryQueryService; consumed by the HTTP interface
 * layer in place of direct repository access.
 *
 * @module libs/core/src/inventory/application/services
 * @see {@link InventoryQueryService} for the implementation
 */
import type {
  InventoryFilters,
  InventoryPagination,
  VariantAvailability,
  VariantStockRow,
  ProductStockAggregate,
  DuplicatePositionReport,
  ProvenanceBackfillStatus,
} from '../../domain/types/inventory.types';
import type {
  InventoryOwnerQuery,
  InventoryOwnerResolution,
} from '../../domain/types/inventory-owner.types';
import type { LocatedReservedSum } from '../../domain/ports/reservation-ledger-reader.port';
import type { GetStockViewInput, VariantStockView } from '../../domain/types/stock-view.types';
import type { PaginatedInventoryView } from '../types/inventory-view.types';

export interface IInventoryQueryService {
  /**
   * List inventory items with filters + pagination, composing product
   * details onto each item. `view.product` is `null` when the upstream
   * product lookup returned null for that item's productId.
   */
  listInventoryItems(
    filters: InventoryFilters,
    pagination: InventoryPagination
  ): Promise<PaginatedInventoryView>;

  /**
   * Batch per-variant availability lookup (#792 PR 2).
   *
   * Returns one row per requested variant ID with `availableQuantity`
   * summed across all locations and the distinct-location count. Variants
   * with no inventory rows are zero-filled so the caller can build a
   * `Map<variantId, VariantAvailability>` directly. Output order matches
   * input order.
   *
   * Each row also carries `availableToPromise` (#2323) — the GLOBAL-scope
   * answer from `IAvailabilityService`, i.e. `totalAvailable` net of OL's own
   * published reservations and with NO per-destination buffer applied (a
   * publishing caller applies the channel Control downstream). It is `null`
   * exactly when OpenLinker does not know, which a publishing caller must
   * treat as "suppress the write", never as zero and never as a reason to fall
   * back to `totalAvailable`.
   */
  getAvailabilityByVariantIds(
    variantIds: readonly string[],
    /**
     * `forPublish` (#4775): the caller writes the answer to a channel. A
     * variant with no stock source at all (no position, live or stale, and no
     * active `InventoryMaster` claiming its product - `IStockSourceService`)
     * then reads `availableToPromise: null` instead of a zero-filled `0`, so
     * the caller writes nothing for it rather than taking an offer off sale.
     */
    options?: { forPublish?: boolean }
  ): Promise<readonly VariantAvailability[]>;

  /**
   * The stock view (#3621): one entry per requested variant, in input order -
   * master totals over live positions, the global-scope available-to-promise
   * with its provenance, the advisory-hold split (`heldCounted` /
   * `heldRecordedOnly`), the live position count, every position (stale ones
   * flagged) and a stale-sync flag against `staleSyncThresholdMs`.
   *
   * **Never invents a number.** If the availability or the ledger read cannot
   * answer, the WHOLE batch is `provenance: 'unknown'` with ATP and both held
   * figures `null` (a partial answer would mix variants computed against a
   * ledger term with ones computed against nothing). A variant with no
   * positions is a known `0` with provenance `'computed'`. The raw
   * `olReservedQuantity` counter is never returned: it sums both stamps, so
   * the figures here come from the ledger scoped by `atpEffect`.
   *
   * @throws Error when more than `MAX_STOCK_VIEW_VARIANT_IDS` ids are passed
   */
  getStockViewByVariantIds(input: GetStockViewInput): Promise<readonly VariantStockView[]>;

  /**
   * Presence-preserving counterpart of {@link getAvailabilityByVariantIds}
   * (#2765): returns a row ONLY for a variant that actually has non-stale
   * inventory rows, so an absent variant is absent rather than a `0`.
   *
   * The zero-fill above is right for a caller that publishes a quantity —
   * master is authoritative including 0 (#824). It is wrong for a caller
   * that RENDERS stock, because `0` and "never synced by an inventory
   * master" are then indistinguishable, and the operator is shown a red
   * "Out of stock" badge asserting something no adapter ever reported.
   * Ask for this read when the difference matters; keep the zero-filled one
   * when it does not.
   *
   * Returns the REPOSITORY-layer {@link VariantStockRow}, not the
   * service-layer {@link VariantAvailability} (#2323/#2765 integration): this
   * is a straight pass-through that consults no reservation ledger, so it
   * cannot answer `availableToPromise`, and inventing one here is exactly
   * what the #2323 shape split exists to prevent. A caller that must PUBLISH
   * a quantity uses {@link getAvailabilityByVariantIds}; this read serves
   * callers that RENDER stock.
   */
  findAvailabilityByVariantIds(
    variantIds: readonly string[]
  ): Promise<readonly VariantStockRow[]>;

  /**
   * Bin/shelf codes per variant (#3402/#3410), for pack-bench DISPLAY. See
   * `InventoryRepositoryPort.findBinCodesByVariantIds` for the full contract
   * — first non-null wins across a variant's positions, no availability or
   * publishing semantics attached.
   */
  findBinCodesByVariantIds(
    variantIds: readonly string[]
  ): Promise<ReadonlyMap<string, string>>;

  /**
   * Product-level stock aggregates for the given product IDs (#1720).
   *
   * Cross-context display-enrichment seam for the products catalog cockpit:
   * one row per product that has at least one live inventory row, with
   * available/reserved quantities summed across all rows and the most recent
   * stock write timestamp. Products with no inventory rows are absent from
   * the result - the caller decides how to present them (the API layer
   * zero-fills). Empty input returns []; input is capped at 200 IDs per call
   * (mirrors the availability read's request cap).
   */
  getProductStockAggregates(
    productIds: readonly string[]
  ): Promise<readonly ProductStockAggregate[]>;

  /**
   * Read-only duplicate inventory-position report (#2319, ADR-058 step (iii)).
   *
   * Detection only: nothing is repaired and nothing is written. Groups rows by
   * the FOUR-column position key (product, variant, location, source
   * connection) — provenance is part of the key because ADR-058 decision (2)
   * makes cross-source coexistence legitimate, so rows differing only in which
   * connection owns them are not duplicates.
   *
   * `groupCount` is the UNCAPPED #2325 readiness gate (0 ⇒ the recreated unique
   * index can be built); `maxGroups` bounds only the returned detail.
   *
   * @param maxGroups detail cap, default 100, hard maximum
   *   {@link MAX_DUPLICATE_POSITION_GROUPS}
   * @throws Error when `maxGroups` is out of range
   */
  getDuplicatePositionReport(maxGroups?: number): Promise<DuplicatePositionReport>;

  /**
   * Live status of the #2317 provenance backfill (#3240) — the second,
   * independent readiness condition for #2325 alongside
   * {@link getDuplicatePositionReport}'s `groupCount`. See
   * {@link ProvenanceBackfillStatus} for why `remainingNull` is always a live
   * read and what `latchedAt` reports about the backfill's own persisted
   * completion stamp.
   */
  getProvenanceBackfillStatus(): Promise<ProvenanceBackfillStatus>;

  /**
   * Which connection owns the live stock for one product (and variant) — the
   * provenance read behind a per-line write to "the" product master (#3486).
   *
   * The cross-context seam for {@link resolveInventoryPositionOwner}: a sibling
   * context (the returns restock) may not read the inventory repository port, so
   * it asks here and gets the same answer the sale decrement (#3453) acts on.
   * Reads live (`isStale = false`) positions only; never throws for a modelled
   * condition — no position, unknown provenance and several owners are all
   * `blocked` results the caller names to the operator.
   *
   * **Single-product by design (#3498 review)** — one query per call, unlike
   * the sale decrement's own `findLiveOwnerPositions`, which batches across a
   * work's lines. The returns write path is per line (`disposeLine`) so this
   * costs no N+1 there; a future caller that loops over several lines of one
   * return or work should reach for a batched sibling of this method rather
   * than call it once per line (the `getEarliestOrderDateByConnection`, #2083,
   * lesson).
   */
  resolveStockOwner(query: InventoryOwnerQuery): Promise<InventoryOwnerResolution>;

  /**
   * Units OpenLinker has already PROMISED, per `(location, variant)` (#3475):
   * the live, non-stale sum of `held` reservations stamped `atpEffect =
   * 'published'` (ADR-061 decision 1) - the same definition `IAvailabilityService`
   * subtracts, partitioned by location because the fulfilment router chooses
   * between locations rather than publishing one number.
   *
   * Only `published` holds count: a `diagnostic` hold is recorded for visibility
   * and by definition restricts nothing. Only LOCATED positions appear. Entries
   * exist only for non-zero pairs; an absent pair means nothing is promised.
   *
   * `excludeOrderRecordId` leaves out one order's own holds - the router passes the
   * order it is placing, whose hold exists before routing runs (#3480).
   *
   * Throws when the ledger cannot be read. A caller that must not over-allocate
   * has to treat that as "unknown", never as zero.
   */
  listPublishedReservedByLocation(
    variantIds: readonly string[],
    options?: { readonly excludeOrderRecordId?: string }
  ): Promise<readonly LocatedReservedSum[]>;
}
