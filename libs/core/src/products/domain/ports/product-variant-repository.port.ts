/**
 * Product Variant Repository Port
 *
 * Defines the contract for product variant persistence operations. Implemented by
 * infrastructure repositories to provide variant storage capabilities.
 * This port abstracts the database implementation, allowing the application
 * layer to work with domain entities without depending on specific infrastructure.
 *
 * @module libs/core/src/products/domain/ports
 * @see {@link ProductVariantRepository} for the TypeORM implementation
 */
import type { PackingStep } from '../types/packing-step.types';
import type { ProductVariant } from '../entities/product-variant.entity';
import type {
  ProductVariantListFilters,
  ProductPagination,
  PaginatedProductVariants,
  VariantPhysicalDimensionsFill,
  VariantCost,
} from '../types/product.types';
import type { StoredTaxRate } from '../types/tax-rate.types';

/**
 * Product Variant Repository Port
 *
 * Interface for product variant persistence operations. Implementations handle
 * the specifics of the underlying database technology (TypeORM, etc.)
 * and map between domain entities and ORM entities.
 */
export interface ProductVariantRepositoryPort {
  /**
   * Find variant by internal ID
   *
   * @param id - Internal OpenLinker variant ID
   * @returns Product variant domain entity or null if not found
   */
  findById(id: string): Promise<ProductVariant | null>;

  /** Narrow absolute-set on `packingSteps` only (#4370); `false` = no such variant. Sole writer. */
  setPackingSteps(variantId: string, steps: readonly PackingStep[]): Promise<boolean>;

  /** The variant's own stored steps, or `null` when the variant does not exist. */
  getPackingSteps(variantId: string): Promise<PackingStep[] | null>;

  /** The variant's and its product's steps, per variant id, in ONE query (#4370). */
  findPackingStepsForVariants(
    variantIds: readonly string[]
  ): Promise<Map<string, { variantSteps: PackingStep[]; productSteps: PackingStep[] }>>;

  /**
   * Find all variants for a product
   *
   * @param productId - Internal OpenLinker product ID
   * @returns Array of product variant domain entities
   */
  findByProductId(productId: string): Promise<ProductVariant[]>;

  /**
   * Batch variant lookup for the given product IDs (#2172 review,
   * SUGGESTION 4) — a single query scoped to the given id set, as opposed to
   * a `Promise.all` fan-out over {@link findByProductId} once per product.
   * Empty input returns `[]` without a storage round-trip.
   *
   * @param productIds - Internal OpenLinker product IDs
   * @returns Array of product variant domain entities across every matching product
   */
  findByProductIds(productIds: readonly string[]): Promise<ProductVariant[]>;

  /**
   * Count variants per product for the given product IDs (#1720).
   * Returns a Map<productId, count>; products with zero variants are
   * omitted. Empty input returns an empty Map without a storage round-trip.
   *
   * A superseded synthetic variant is not counted (#4623): the stale synthetic
   * variant of a simple product that later got combinations, with no
   * `ProductVariant`, `Offer` or `ShopProduct` mapping. Both counts apply the
   * same rule, so the list does not report it as deleted at source.
   *
   * @param productIds - Internal OpenLinker product IDs
   * @returns Map of productId to variant count
   */
  countByProductIds(productIds: readonly string[]): Promise<Map<string, number>>;

  /**
   * Count STALE variants (#1599 — deleted at the master) per product for the
   * given product IDs (#2447 — list-page "deleted at source" badge). Returns
   * a Map<productId, staleCount>; products with zero stale variants are
   * omitted, matching {@link countByProductIds}. Empty input returns an
   * empty Map without a storage round-trip. A superseded synthetic variant is
   * not counted (see {@link countByProductIds}).
   *
   * @param productIds - Internal OpenLinker product IDs
   * @returns Map of productId to stale-variant count
   */
  countStaleByProductIds(productIds: readonly string[]): Promise<Map<string, number>>;

  /**
   * Find variant by SKU
   *
   * @param sku - SKU string
   * @returns Product variant domain entity or null if not found
   */
  findBySku(sku: string): Promise<ProductVariant | null>;

  /**
   * Find variants by SKU list
   *
   * @param skus - Array of SKU strings
   * @returns Array of product variant domain entities
   */
  findBySkuIn(skus: string[]): Promise<ProductVariant[]>;

  /**
   * Find variants by internal variant id list
   *
   * Batched counterpart to `findById`. Used where a caller holds a set of
   * variant ids and needs their owning products in one query rather than a
   * per-id fan-out (e.g. the bulk-batch summary projection, #2234).
   *
   * @param ids - Array of internal OpenLinker variant IDs
   * @returns Array of product variant domain entities (missing ids are omitted)
   */
  findByIdIn(ids: readonly string[]): Promise<ProductVariant[]>;

  /**
   * Find variants by EAN or GTIN list, scoped to master catalog connection
   *
   * @param connectionId - Master catalog connection ID
   * @param values - Array of EAN/GTIN strings
   * @param field - Barcode field to match ('ean' or 'gtin')
   * @returns Array of product variant domain entities
   */
  findByEanOrGtinIn(
    connectionId: string,
    values: string[],
    field: 'ean' | 'gtin'
  ): Promise<ProductVariant[]>;

  /**
   * Upsert variant (create or update by internal ID)
   *
   * If variant with given ID exists, updates it. Otherwise, creates new variant.
   *
   * @param variant - Product variant domain entity with internal ID
   * @returns Upserted variant domain entity
   */
  upsert(variant: ProductVariant): Promise<ProductVariant>;

  /**
   * Upsert multiple variants for a product
   *
   * Upserts all provided variants. Useful for batch operations.
   *
   * @param variants - Array of product variant domain entities
   * @returns Array of upserted variant domain entities
   */
  upsertMany(variants: ProductVariant[]): Promise<ProductVariant[]>;

  /**
   * Find variants matching filters with offset pagination.
   * Results are ordered by createdAt DESC.
   */
  findMany(
    filters: ProductVariantListFilters,
    pagination: ProductPagination
  ): Promise<PaginatedProductVariants>;

  /**
   * The page WITHOUT its total (#2944).
   *
   * A paged read stops after its `LIMIT`; the `COUNT` beside it cannot stop at
   * all, so under a predicate no plain index serves - here the SKU / EAN / GTIN `ILIKE` search - the count
   * scans the table however small the page is. This read pays only for the page.
   *
   * It applies the identical predicate to {@link countMany}: both are built by
   * one private `buildFilteredQuery`, so the total can never describe a
   * different set than the page.
   *
   * {@link findMany} deliberately does NOT delegate to this method plus
   * {@link countMany}. It keeps the single `getManyAndCount()` it already had,
   * so `?withTotal=true` - the default, and every caller not yet migrated -
   * emits exactly the two statements it emitted before #2944, on the one query
   * runner it emitted them on. Composing would be a second, unmeasured change
   * (two pool connections per list request) smuggled into a change about
   * something else.
   *
   * Note what that does NOT claim. Read against typeorm@0.3.17 rather than
   * assumed: `getManyAndCount` runs `executeEntitiesAndRawResults` and then
   * `executeCountQuery` unconditionally and sequentially. There is no
   * short-page branch and no `lazyCount` - the identifier does not exist in
   * that version. The count always runs, which is the argument FOR splitting
   * it out, not against.
   */
  findManyRows(
    filters: ProductVariantListFilters,
    pagination: ProductPagination
  ): Promise<ProductVariant[]>;

  /**
   * The total WITHOUT its page (#2944) - the second half of {@link findManyRows}.
   *
   * Takes no pagination, which is the point: the answer depends on the filters
   * alone, so a caller may cache it per filter combination and paging through a
   * result set never recomputes it.
   */
  countMany(filters: ProductVariantListFilters): Promise<number>;

  /**
   * Soft-mark every live variant of `productId` NOT in `keepVariantIds` as
   * stale (#1599 — deleted at the master). An empty keep-set marks all live
   * variants (the product-fully-deleted / 404 path). Returns the ids actually
   * flipped (already-stale rows are skipped, preserving their `staleAt`).
   *
   * @param productId - Internal OpenLinker product ID
   * @param keepVariantIds - Variant ids present in the current master response
   * @returns Ids of the variants newly marked stale
   */
  markStaleExceptVariants(
    productId: string,
    keepVariantIds: readonly string[]
  ): Promise<string[]>;

  /**
   * End the ADR-077 tax-basis correction window for these variants: clear
   * `priceBasisPending`. Called only once the corrected price has been
   * reported (or found unchanged), so a report that failed keeps the variant
   * pending and the next price move is still treated as the correction.
   * An empty list is a no-op.
   */
  clearPriceBasisPending(variantIds: readonly string[]): Promise<void>;

  /**
   * Record what the ProductMaster said about this variant's tax rate (#2054).
   *
   * A separate writer from `upsert` / `upsertMany`, for the same reason the
   * product side is: the ordinary sync upsert carries no rate, so letting it
   * round-trip these columns would blank a value the tax read just wrote.
   *
   * Written only by a master that keys tax per variant. On a product-keyed
   * master (PrestaShop) these rows stay untouched, so the product's rate
   * applies - `effectiveTaxRate` treats an absent override as "no opinion",
   * never as "no rate".
   */
  recordTaxRate(variantId: string, rate: StoredTaxRate): Promise<void>;

  /**
   * Remove any stored override, so the variant resolves through the product
   * again (#2054 review).
   *
   * The counterpart of `recordTaxRate`, and not expressible through it: an
   * `inherited` read means *this variant has no override*, which is the
   * genuinely-absent row (`code`, `country` and `readAt` all null) - not the
   * `{ code: null, readAt: <now> }` shape that says *the shop was asked and has
   * no rate*. Without this writer an override written once was never removed,
   * so a variant moved back to `tax_class: 'parent'` kept settling every order
   * line at its old rate forever.
   */
  clearTaxRate(variantId: string): Promise<void>;

  /** Read the stored override for one variant. `null` when the variant is unknown. */
  findTaxRate(variantId: string): Promise<StoredTaxRate | null>;

  /**
   * Record operator-authored physical dimensions (#3403, mockup-parity epic
   * #3401) — the dedicated writer for `weightGrams`/`lengthMm`/`widthMm`/
   * `heightMm`, mirroring `recordTaxRate`'s single-writer discipline: the
   * master-sync upsert must never blank a value an operator typed in.
   * `null` on any field clears it back to "not recorded".
   */
  recordPhysicalDimensions(
    variantId: string,
    dims: {
      readonly weightGrams?: number | null;
      readonly lengthMm?: number | null;
      readonly widthMm?: number | null;
      readonly heightMm?: number | null;
    }
  ): Promise<void>;

  /**
   * Fill-when-NULL writer for the four physical columns (#3650): each column
   * is set only while it is still NULL, so a value already present - typed by
   * an operator or filled by an earlier sync - is never overwritten. Distinct
   * from `recordPhysicalDimensions`, which is the unconditional operator
   * writer. Absent/`null` fields are skipped, never written as NULL.
   *
   * Takes every variant of a product at once and writes them in ONE statement:
   * the catalogue sweep calls this per product on every tick, so a statement
   * per variant would be a per-tick cost for the life of the install.
   * Returns how many variants had at least one column actually filled; empty
   * input (or input with no numeric field) returns 0 without a round-trip.
   */
  fillPhysicalDimensionsIfAbsent(fills: readonly VariantPhysicalDimensionsFill[]): Promise<number>;

  /**
   * Record or clear (`null`) the operator-authored net unit cost (#3588, D27),
   * stamping `costUpdatedAt` / `costUpdatedByUserId`. Unconditional. Returns
   * false when the variant does not exist.
   */
  recordCost(variantId: string, cost: VariantCost | null, actorUserId: string): Promise<boolean>;

  /**
   * Fill-when-NULL bulk cost write (#3588): sets the cost only on variants that
   * have none, in one atomic statement, and reports which ids were filled,
   * already had a cost, or do not exist.
   */
  fillCostIfAbsent(
    variantIds: readonly string[],
    cost: VariantCost,
    actorUserId: string
  ): Promise<{ filled: string[]; skippedAlreadySet: string[]; notFound: string[] }>;
}
