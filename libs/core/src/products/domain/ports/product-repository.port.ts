/**
 * Product Repository Port
 *
 * Defines the contract for product persistence operations. Implemented by
 * infrastructure repositories to provide product storage capabilities.
 * This port abstracts the database implementation, allowing the application
 * layer to work with domain entities without depending on specific infrastructure.
 *
 * @module libs/core/src/products/domain/ports
 * @see {@link ProductRepository} for the TypeORM implementation
 */
import type { PackingStep } from '../types/packing-step.types';
import type { Product } from '../entities/product.entity';
import type { StoredTaxRate } from '../types/tax-rate.types';
import type {
  ConnectionTaxRateCoverage,
  TaxRateCoverage,
} from '../types/tax-rate-coverage.types';
import type {
  ProductListFilters,
  ProductPagination,
  ProductListSort,
  PaginatedProducts,
} from '../types/product.types';

/**
 * Product Repository Port
 *
 * Interface for product persistence operations. Implementations handle
 * the specifics of the underlying database technology (TypeORM, etc.)
 * and map between domain entities and ORM entities.
 */
export interface ProductRepositoryPort {
  /**
   * Find product by internal ID
   *
   * @param id - Internal OpenLinker product ID
   * @returns Product domain entity or null if not found
   */
  findById(id: string): Promise<Product | null>;

  /** Narrow absolute-set on `packingSteps` only (#4370); `false` = no such product. Sole writer. */
  setPackingSteps(productId: string, steps: readonly PackingStep[]): Promise<boolean>;

  /**
   * Which of these products carry packing steps, on the product or on any of its variants (#4363),
   * in ONE query: the list's marker, with no per-row read.
   */
  findIdsWithPackingSteps(productIds: readonly string[]): Promise<Set<string>>;

  /** The stored steps, or `null` when the product does not exist. */
  getPackingSteps(productId: string): Promise<PackingStep[] | null>;

  /**
   * Batch product lookup by internal-id list. Missing ids are silently
   * dropped (no null fillers) — caller maps results by `product.id` if
   * presence matters.
   *
   * Implementations MUST short-circuit on `ids.length === 0` and return
   * `[]` without a storage round-trip. Consumers (incl. the in-memory
   * fake adapter at `@openlinker/core/products/testing`, when added)
   * rely on this contract; calling repositories with empty arrays is a
   * legitimate code path through `IProductsService.getProductsByIds`.
   */
  findByIds(ids: string[]): Promise<Product[]>;

  /**
   * Which of these ids have a product row, in one id-only query. Empty input
   * returns an empty set without a storage round-trip.
   */
  findExistingIds(ids: readonly string[]): Promise<Set<string>>;

  /**
   * Find products matching filters with offset pagination.
   *
   * `sort` is optional; omitting it preserves the historical default
   * ordering (createdAt DESC). Stock filters/sort aggregate the
   * inventory_items table (read-model reporting subquery, #1720).
   */
  findMany(
    filters: ProductListFilters,
    pagination: ProductPagination,
    sort?: ProductListSort
  ): Promise<PaginatedProducts>;

  /**
   * The page WITHOUT its total (#2944).
   *
   * A paged read stops after its `LIMIT`; the `COUNT` beside it cannot stop at
   * all, so under a predicate no plain index serves - here the name / SKU
   * `ILIKE` search - the count scans the table however small the page is. This
   * read pays only for the page.
   *
   * It applies the identical predicate to {@link countMany}: both are built by
   * one private `buildFilteredQuery`, so the total can never describe a
   * different set than the page.
   */
  findManyRows(
    filters: ProductListFilters,
    pagination: ProductPagination,
    sort?: ProductListSort
  ): Promise<Product[]>;

  /**
   * The total WITHOUT its page (#2944) - the second half of {@link findManyRows}.
   *
   * Takes neither pagination nor sort, which is the point: the answer depends
   * on the filters alone, so a caller may cache it per filter combination and
   * paging or re-sorting a result set never recomputes it.
   */
  countMany(filters: ProductListFilters): Promise<number>;

  /**
   * Upsert product (create or update by internal ID)
   *
   * If product with given ID exists, updates it. Otherwise, creates new product.
   *
   * @param product - Product domain entity with internal ID
   * @returns Upserted product domain entity
   */
  upsert(product: Product): Promise<Product>;

  /**
   * Record what the ProductMaster said about this product's tax rate (#2054).
   *
   * A **separate writer** from `upsert`, deliberately. The ordinary product
   * upsert runs on every sync and does not carry a rate, so round-tripping the
   * columns through it would null a value a tax read had just written - the
   * single-writer precedent `order_records.cancelledAt` already follows.
   *
   * Writing `{ code: null, readAt: <now> }` is meaningful and must be
   * persisted: it records *the master was asked and has no rate*, which is a
   * different fact from the untouched *never asked*.
   */
  recordTaxRate(productId: string, rate: StoredTaxRate): Promise<void>;

  /** Read the stored rate for one product. `null` when the product is unknown. */
  findTaxRate(productId: string): Promise<StoredTaxRate | null>;

  /**
   * Count the catalogue by tax-rate read state (#2054, ADR-063 § 4).
   *
   * Both populations must be answerable as a query rather than a crawl: the
   * missing count backs the operator surface and the pre-rollout coverage
   * measurement, the unchecked count backs the sync suggestion. Conflating
   * them is what would make day one read as an outage.
   */
  countTaxRateStates(): Promise<TaxRateCoverage>;

  /**
   * The same counts, broken down per connection (#2256).
   *
   * The pre-rollout measurement is per SHOP, because that is the unit an
   * operator fixes: "the catalogue has no rates" is not actionable when three
   * shops feed it and only one is incomplete. `products` carries no connection
   * of its own, so the grouping comes from `identifier_mappings` - a product
   * mapped on two connections is counted under both, which is the honest
   * answer rather than an arbitrary pick.
   */
  countTaxRateStatesByConnection(): Promise<ConnectionTaxRateCoverage[]>;
}
