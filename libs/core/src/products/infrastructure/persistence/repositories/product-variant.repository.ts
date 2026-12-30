/**
 * Product Variant Repository
 *
 * Repository implementation for product variant persistence operations.
 * Provides data access methods for finding and upserting variants,
 * with conversion between domain entities and ORM entities.
 *
 * Implements ProductVariantRepositoryPort to maintain proper dependency
 * direction and enable easy testing/mocking.
 *
 * @module libs/core/src/products/infrastructure/persistence/repositories
 * @implements {ProductVariantRepositoryPort}
 * @see {@link ProductVariantOrmEntity} for the database entity
 * @see {@link ProductVariantRepositoryPort} for the port interface
 */
import type { PackingStep } from '../../../domain/types/packing-step.types';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Brackets, type SelectQueryBuilder } from 'typeorm';
import { ProductVariantOrmEntity } from '../entities/product-variant.orm-entity';
import type { ProductVariantRepositoryPort } from '../../../domain/ports/product-variant-repository.port';
import type { ProductVariant } from '../../../domain/entities/product-variant.entity';
import type {
  ProductVariantListFilters,
  ProductPagination,
  PaginatedProductVariants,
  VariantPhysicalDimensionsFill,
  VariantCost,
} from '../../../domain/types/product.types';
import type { StoredTaxRate } from '../../../domain/types/tax-rate.types';
import { readTaxRateUnknownReason } from '../../../domain/types/tax-rate.types';
import { normalizeBarcode, normalizeToEan13 } from '../../../domain/utils/barcode-normalization';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';

/**
 * Deterministic variant order (#3588): without an ORDER BY the heap order moves
 * on every UPDATE (each cost PATCH), so the product page's rows jumped.
 */
/**
 * Mapping types that keep a stale variant visible in the list counts (#4623).
 * A `ProductVariant` mapping means the master still names the variant, so its
 * staleness is a real deletion. An `Offer` or `ShopProduct` mapping means a
 * listing was paused with it.
 */
const SUPERSEDED_SYNTHETIC_MAPPING_TYPES = [
  CORE_ENTITY_TYPE.ProductVariant,
  CORE_ENTITY_TYPE.Offer,
  CORE_ENTITY_TYPE.ShopProduct,
];

/**
 * A stale variant that replaced nothing at the source (#4623): the synthetic
 * variant of a simple product that later got combinations. The adapter drops
 * its `ProductVariant` mapping, the product keeps live variants, and no listing
 * points at it. Read-only join on `identifier_mappings` (ADR-036).
 */
const SUPERSEDED_SYNTHETIC_VARIANT_SQL = `variant."isStale" = true
  AND NOT EXISTS (
    SELECT 1 FROM identifier_mappings im
    WHERE im."internalId" = variant."id"
      AND im."entityType" IN (:...supersededMappingTypes)
  )
  AND EXISTS (
    SELECT 1 FROM product_variants live
    WHERE live."productId" = variant."productId" AND live."isStale" = false
  )`;

export const VARIANT_STABLE_ORDER = { sku: { direction: 'ASC', nulls: 'LAST' }, id: 'ASC' } as const;

@Injectable()
export class ProductVariantRepository implements ProductVariantRepositoryPort {
  constructor(
    @InjectRepository(ProductVariantOrmEntity)
    private readonly repository: Repository<ProductVariantOrmEntity>
  ) {}

  async setPackingSteps(variantId: string, steps: readonly PackingStep[]): Promise<boolean> {
    const result = await this.repository.update(
      { id: variantId },
      { packingSteps: steps.map((step) => ({ text: step.text })) }
    );
    return (result.affected ?? 0) > 0;
  }

  async getPackingSteps(variantId: string): Promise<PackingStep[] | null> {
    const row = await this.repository.findOne({ where: { id: variantId }, select: ['id', 'packingSteps'] });
    return row === null ? null : (row.packingSteps ?? []).map((step) => ({ text: step.text }));
  }

  async findPackingStepsForVariants(
    variantIds: readonly string[]
  ): Promise<Map<string, { variantSteps: PackingStep[]; productSteps: PackingStep[] }>> {
    const result = new Map<string, { variantSteps: PackingStep[]; productSteps: PackingStep[] }>();
    if (variantIds.length === 0) return result;
    const rows = await this.repository
      .createQueryBuilder('variant')
      .innerJoin('products', 'product', 'product.id = variant."productId"')
      .select('variant.id', 'id')
      .addSelect('variant."packingSteps"', 'variantSteps')
      .addSelect('product."packingSteps"', 'productSteps')
      .where('variant.id IN (:...ids)', { ids: [...variantIds] })
      .getRawMany<{ id: string; variantSteps: { text: string }[] | null; productSteps: { text: string }[] | null }>();
    for (const row of rows) {
      result.set(row.id, {
        variantSteps: (row.variantSteps ?? []).map((step) => ({ text: step.text })),
        productSteps: (row.productSteps ?? []).map((step) => ({ text: step.text })),
      });
    }
    return result;
  }

  async findById(id: string): Promise<ProductVariant | null> {
    const entity = await this.repository.findOne({
      where: { id },
    });

    if (!entity) {
      return null;
    }

    return this.toDomain(entity);
  }

  async findByProductId(productId: string): Promise<ProductVariant[]> {
    const entities = await this.repository.find({
      where: { productId },
      order: VARIANT_STABLE_ORDER,
    });

    return entities.map((entity) => this.toDomain(entity));
  }

  async findByProductIds(productIds: readonly string[]): Promise<ProductVariant[]> {
    if (productIds.length === 0) return [];

    const entities = await this.repository.find({
      where: { productId: In([...productIds]) },
      order: VARIANT_STABLE_ORDER,
    });

    return entities.map((entity) => this.toDomain(entity));
  }

  async countByProductIds(productIds: readonly string[]): Promise<Map<string, number>> {
    return this.countByProductIdsWithFilter(productIds, false);
  }

  async countStaleByProductIds(productIds: readonly string[]): Promise<Map<string, number>> {
    return this.countByProductIdsWithFilter(productIds, true);
  }

  private async countByProductIdsWithFilter(
    productIds: readonly string[],
    staleOnly: boolean
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (productIds.length === 0) return result;

    const queryBuilder = this.repository
      .createQueryBuilder('variant')
      .select('variant.productId', 'productId')
      .addSelect('COUNT(*)', 'count')
      .where('variant.productId IN (:...productIds)', { productIds: [...productIds] });

    if (staleOnly) {
      queryBuilder.andWhere('variant.isStale = true');
    }
    queryBuilder.andWhere(`NOT (${SUPERSEDED_SYNTHETIC_VARIANT_SQL})`, {
      supersededMappingTypes: SUPERSEDED_SYNTHETIC_MAPPING_TYPES,
    });

    const rows = await queryBuilder
      .groupBy('variant.productId')
      .getRawMany<{ productId: string; count: string }>();

    // COUNT(*) comes back as bigint (string) through TypeORM's raw-query path.
    for (const row of rows) {
      result.set(row.productId, Number(row.count));
    }
    return result;
  }

  async findBySku(sku: string): Promise<ProductVariant | null> {
    const entity = await this.repository.findOne({
      where: { sku },
    });

    if (!entity) {
      return null;
    }

    return this.toDomain(entity);
  }

  async findBySkuIn(skus: string[]): Promise<ProductVariant[]> {
    if (skus.length === 0) {
      return [];
    }

    const entities = await this.repository.find({
      where: { sku: In(skus) },
    });

    return entities.map((entity) => this.toDomain(entity));
  }

  async findByIdIn(ids: readonly string[]): Promise<ProductVariant[]> {
    if (ids.length === 0) {
      return [];
    }

    const entities = await this.repository.find({
      where: { id: In([...ids]) },
    });

    return entities.map((entity) => this.toDomain(entity));
  }

  async findByEanOrGtinIn(
    connectionId: string,
    values: string[],
    field: 'ean' | 'gtin'
  ): Promise<ProductVariant[]> {
    const normalizedValues = [
      ...new Set(
        values.flatMap((value) => {
          if (field === 'ean') {
            // normalizeToEan13 converts UPC-A (12-digit) → EAN-13; search both forms
            // so rows inserted before the normalization fix are still found.
            const ean13 = normalizeToEan13(value);
            const raw = normalizeBarcode(value);
            if (!ean13 && !raw) return [];
            return [...new Set([ean13, raw].filter((v): v is string => !!v))];
          }
          const normalized = normalizeBarcode(value);
          return normalized ? [normalized] : [];
        })
      ),
    ];
    if (normalizedValues.length === 0) {
      return [];
    }

    const attributeKey = field === 'ean' ? 'ean' : 'gtin';

    const entities = await this.repository
      .createQueryBuilder('variant')
      .innerJoin(
        'identifier_mappings',
        'mapping',
        `
          mapping.internalId = variant.id
          AND mapping.connectionId = :connectionId
          AND mapping.entityType = :entityType
        `,
        {
          connectionId,
          entityType: CORE_ENTITY_TYPE.ProductVariant,
        }
      )
      .where(
        new Brackets((qb) => {
          qb.where(`variant.${field} IN (:...values)`, { values: normalizedValues }).orWhere(
            `(variant.${field} IS NULL AND variant.attributes ->> '${attributeKey}' IN (:...values))`,
            { values: normalizedValues }
          );
        })
      )
      .getMany();

    return entities.map((entity) => this.toDomain(entity));
  }

  /**
   * The WHERE clause shared by every read of this list (#2944).
   *
   * `findMany`, `findManyRows` and `countMany` all start here, so the total can
   * never describe a different set than the page: there is one predicate, and
   * the three methods differ only in what they do after it.
   */
  private buildFilteredQuery(
    filters: ProductVariantListFilters
  ): SelectQueryBuilder<ProductVariantOrmEntity> {
    const qb = this.repository.createQueryBuilder('variant');

    if (filters.productId) {
      qb.andWhere('variant.productId = :productId', { productId: filters.productId });
    }

    if (filters.search) {
      const escapedSearch = filters.search.replace(/[%_]/g, '\\$&');
      qb.andWhere(
        '(variant.sku ILIKE :search OR variant.ean ILIKE :search OR variant.gtin ILIKE :search)',
        { search: `%${escapedSearch}%` }
      );
    }

    if (filters.connectionId) {
      qb.innerJoin(
        'identifier_mappings',
        'mapping',
        `mapping.internalId = variant.id AND mapping.connectionId = :connectionId AND mapping.entityType = :entityType`,
        { connectionId: filters.connectionId, entityType: CORE_ENTITY_TYPE.ProductVariant }
      );
    }

    if (filters.hasIdentifiers) {
      qb.andWhere(
        '(variant.ean IS NOT NULL OR variant.gtin IS NOT NULL OR variant.sku IS NOT NULL)'
      );
    }

    return qb;
  }

  /** {@link buildFilteredQuery} plus this list's ordering and page window. */
  private buildPagedQuery(
    filters: ProductVariantListFilters,
    pagination: ProductPagination
  ): SelectQueryBuilder<ProductVariantOrmEntity> {
    return this.buildFilteredQuery(filters)
      .orderBy('variant.createdAt', 'DESC')
      // Variants created by one sync share createdAt; without these ties fall back to heap
      // order, which moves on every UPDATE (e.g. a cost edit) and makes rows jump (#3588).
      .addOrderBy('variant.sku', 'ASC', 'NULLS LAST')
      .addOrderBy('variant.id', 'ASC')
      .skip(pagination.offset)
      .take(pagination.limit);
  }

  async findMany(
    filters: ProductVariantListFilters,
    pagination: ProductPagination
  ): Promise<PaginatedProductVariants> {
    // Deliberately still ONE `getManyAndCount()` rather than `findManyRows()` +
    // `countMany()`, so `?withTotal=true` - the default - emits exactly the two
    // statements it emitted before #2944, on the one query runner it emitted
    // them on. Composing would be an unmeasured second change (two pool
    // connections per list request) inside a change about something else.
    //
    // It is NOT because the count is skipped for a short page. Read against
    // typeorm@0.3.17: `getManyAndCount` awaits `executeEntitiesAndRawResults`
    // and then `executeCountQuery`, unconditionally and sequentially, with no
    // short-page branch. The count always runs - which is the argument for
    // splitting it out, not against.
    const [entities, total] = await this.buildPagedQuery(filters, pagination).getManyAndCount();
    return { items: entities.map((e) => this.toDomain(e)), total };
  }

  async findManyRows(
    filters: ProductVariantListFilters,
    pagination: ProductPagination
  ): Promise<ProductVariant[]> {
    const entities = await this.buildPagedQuery(filters, pagination).getMany();
    return entities.map((e) => this.toDomain(e));
  }

  async countMany(filters: ProductVariantListFilters): Promise<number> {
    return this.buildFilteredQuery(filters).getCount();
  }

  /**
   * Soft-mark every live variant of `productId` that is NOT in `keepVariantIds`
   * as stale (#1599), returning the ids actually flipped. Mirrors the inventory
   * `markStaleExceptVariants` intent, but `product_variants` is keyed by a
   * non-null `id` PK, so no three-valued NULL handling is needed. An empty
   * keep-set marks EVERY live row (the product-fully-deleted / 404 path) — the
   * `NOT IN` clause is only appended when there is something to keep, because
   * `id NOT IN ()` is invalid SQL. Already-stale rows are skipped so `staleAt`
   * keeps the first-marked timestamp.
   */
  async clearPriceBasisPending(variantIds: readonly string[]): Promise<void> {
    if (variantIds.length === 0) {
      return;
    }
    await this.repository
      .createQueryBuilder()
      .update(ProductVariantOrmEntity)
      .set({ priceBasisPending: false })
      .where('id IN (:...ids)', { ids: [...variantIds] })
      .andWhere('priceBasisPending = true')
      .execute();
  }

  async markStaleExceptVariants(
    productId: string,
    keepVariantIds: readonly string[]
  ): Promise<string[]> {
    const qb = this.repository
      .createQueryBuilder()
      .update(ProductVariantOrmEntity)
      .set({ isStale: true, staleAt: () => 'NOW()' })
      .where('productId = :productId', { productId })
      .andWhere('isStale = false');

    if (keepVariantIds.length > 0) {
      qb.andWhere('id NOT IN (:...keep)', { keep: [...keepVariantIds] });
    }

    // Array form of `.returning(...)` — resolves column metadata and emits a
    // quoted identifier. (The string form produces the same quoted SQL in
    // TypeORM 0.3.17's UpdateQueryBuilder, but the array form is the documented,
    // version-robust way and matches the sibling inventory repository.)
    const result = await qb.returning(['id']).execute();
    const raw = result.raw as { id: string }[];
    return raw.map((row) => row.id);
  }

  async upsert(variant: ProductVariant): Promise<ProductVariant> {
    const entity = this.toOrmEntity(variant);
    const saved = await this.repository.save(entity);
    return this.toDomain(saved);
  }

  async upsertMany(variants: ProductVariant[]): Promise<ProductVariant[]> {
    if (variants.length === 0) {
      return [];
    }

    // Validate that all variants have a productId
    const productId = variants[0]?.productId;
    if (!productId) {
      throw new Error('Variant must have a productId');
    }

    // Save variants - let database foreign key constraint handle product existence
    // If product doesn't exist, database will throw FK constraint violation
    // This is more reliable than explicit check (avoids transaction visibility issues)
    const entities = variants.map((variant) => this.toOrmEntity(variant));
    try {
      const saved = await this.repository.save(entities);
      return saved.map((entity) => this.toDomain(entity));
    } catch (error) {
      // Enhance error message for foreign key constraint violations
      if (
        error instanceof Error &&
        (error.message.includes('foreign key') ||
          error.message.includes('FK_') ||
          error.message.includes('violates foreign key constraint'))
      ) {
        throw new Error(
          `Cannot save variants: Product with id ${productId} does not exist. Ensure product is saved before variants.`
        );
      }
      throw error;
    }
  }

  /**
   * Map ORM entity to domain entity.
   *
   * TypeORM surfaces `decimal` columns as strings; `!== null` preserves
   * `price=0` (a truthy shortcut would coerce it to `undefined`). Null on
   * the ORM side becomes `undefined` on the domain side to match the
   * optional `ProductVariant.price?: number` shape — see the entity comment.
   */
  private toDomain(entity: ProductVariantOrmEntity): ProductVariant {
    return {
      id: entity.id,
      productId: entity.productId,
      sku: entity.sku,
      attributes: entity.attributes,
      ean: entity.ean,
      gtin: entity.gtin,
      price: entity.price !== null ? Number(entity.price) : undefined,
      images: entity.images,
      isStale: entity.isStale,
      staleAt: entity.staleAt,
      priceBasisPending: entity.priceBasisPending,
      // #2255 — read surface for the variant table's rate column. An absent
      // override is rendered as "inherited from the product", never as a gap.
      taxRate: entity.taxRate,
      taxRateCountry: entity.taxRateCountry,
      taxRateReadAt: entity.taxRateReadAt,
      taxRateUnknownReason: readTaxRateUnknownReason(entity.taxRateUnknownReason),
      // #3403 — operator-authored, read-only at this layer (see toOrmEntity).
      weightGrams: entity.weightGrams,
      lengthMm: entity.lengthMm,
      widthMm: entity.widthMm,
      heightMm: entity.heightMm,
      // #3588 — operator-authored net cost, read-only at this layer.
      netUnitCost: entity.netUnitCost,
      costCurrency: entity.costCurrency,
      costUpdatedAt: entity.costUpdatedAt,
      costUpdatedByUserId: entity.costUpdatedByUserId,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  /**
   * Map domain entity to ORM entity
   */
  private toOrmEntity(variant: ProductVariant): ProductVariantOrmEntity {
    const entity = new ProductVariantOrmEntity();
    entity.id = variant.id;
    entity.productId = variant.productId;
    entity.sku = variant.sku;
    entity.attributes = variant.attributes;
    entity.ean = variant.ean;
    entity.gtin = variant.gtin;
    entity.price = variant.price ?? null;
    // Sync-derived like `attributes`: every master sync restates it, and a
    // master that names no picture of the variant's own clears a stale one.
    entity.images = variant.images ?? null;
    // Un-stale on reappearance: a master re-sync builds the domain variant
    // without staleness set, so upsert clears the flag (#1599). Callers that
    // intend to mark stale use markStaleExceptVariants, not upsert.
    entity.isStale = variant.isStale ?? false;
    entity.staleAt = variant.staleAt ?? null;
    // `priceBasisPending` (ADR-077) is deliberately absent: it is cleared only
    // by `clearPriceBasisPending`, once the corrected price was reported.
    // Adapters may omit timestamps on first insert; TypeORM's @CreateDateColumn
    // and @UpdateDateColumn populate them in that case.
    if (variant.createdAt) entity.createdAt = variant.createdAt;
    if (variant.updatedAt) entity.updatedAt = variant.updatedAt;
    // The three tax-rate columns are deliberately absent (#2054): the sync
    // upsert carries no rate, so writing them here would blank an override
    // `recordTaxRate` had just written. Same single-writer rule as the
    // product side.
    //
    // The four #3403 physical-dimension columns are absent for the SAME
    // reason: they are operator-authored, never sync-derived, and a master
    // re-sync must not silently blank a value someone typed in.
    // `recordPhysicalDimensions` is their dedicated writer.
    //
    // The four #3588 cost columns (`netUnitCost`, `costCurrency`,
    // `costUpdatedAt`, `costUpdatedByUserId`) are absent for the same reason,
    // and a stricter one: provenance must never be restated by a sync.
    // `recordCost` / `fillCostIfAbsent` are their only writers.
    return entity;
  }

  /**
   * Record operator-authored physical dimensions (#3403, mockup-parity epic
   * #3401). The dedicated single writer for these four columns — the
   * `recordTaxRate` precedent — so the master-sync upsert (`toOrmEntity`,
   * above) can never blank a value an operator typed in. `null` clears a
   * field back to "not recorded".
   */
  async recordPhysicalDimensions(
    variantId: string,
    dims: {
      readonly weightGrams?: number | null;
      readonly lengthMm?: number | null;
      readonly widthMm?: number | null;
      readonly heightMm?: number | null;
    }
  ): Promise<void> {
    await this.repository.update({ id: variantId }, dims);
  }

  /**
   * Fill-when-NULL counterpart of `recordPhysicalDimensions` (#3650). One
   * statement for all the given variants, with a per-column COALESCE, so the
   * "is it still empty" test and the write are atomic: a concurrent operator
   * write between a read and this update can never be clobbered. The WHERE
   * clause restricts the statement to rows where at least one supplied column
   * is still NULL, which keeps a steady-state sweep from rewriting every row
   * (and bumping `updatedAt`).
   *
   * Raw SQL because TypeORM's update builder has no `UPDATE ... FROM`, which is
   * what lets one statement carry a different value set per variant. Every
   * value travels as a bound `$n` parameter; only the fixed column names are
   * spelled into the text.
   */
  async fillPhysicalDimensionsIfAbsent(
    fills: readonly VariantPhysicalDimensionsFill[]
  ): Promise<number> {
    const columns = ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'] as const;
    const rows = fills.filter((fill) => columns.some((c) => typeof fill[c] === 'number'));
    if (rows.length === 0) {
      return 0;
    }

    // A non-numeric field is bound as NULL, which the COALESCE and the WHERE
    // below both read as "not supplied" - so it can never blank a column.
    const params: (string | number | null)[] = [];
    const tuples = rows.map((fill) => {
      params.push(fill.variantId);
      const slots = [`$${params.length}::text`];
      for (const column of columns) {
        const value = fill[column];
        params.push(typeof value === 'number' ? value : null);
        slots.push(`$${params.length}::int`);
      }
      return `(${slots.join(', ')})`;
    });
    const assignments = columns.map((c) => `"${c}" = COALESCE(pv."${c}", v."${c}")`).join(', ');
    const fillable = columns
      .map((c) => `(pv."${c}" IS NULL AND v."${c}" IS NOT NULL)`)
      .join(' OR ');

    const result = (await this.repository.query(
      `UPDATE "product_variants" AS pv
          SET ${assignments}, "updatedAt" = now()
         FROM (VALUES ${tuples.join(', ')})
           AS v("id", "weightGrams", "lengthMm", "widthMm", "heightMm")
        WHERE pv."id" = v."id"
          AND (${fillable})
    RETURNING pv."id"`,
      params
    )) as unknown;

    // node-postgres surfaces an UPDATE as `[rows, affectedCount]` through
    // TypeORM's raw query (`InventoryRepository.markSameSourceOrphanPositionsStale`
    // documents the same shape);
    // normalised so a driver returning the plain row array still counts right.
    const outer = Array.isArray(result) ? result : [];
    const returned: unknown[] = Array.isArray(outer[0]) ? outer[0] : outer;
    return returned.length;
  }

  /**
   * Record (or clear, with `null`) the operator-authored net unit cost (#3588).
   * Unconditional, like `recordPhysicalDimensions`; stamps provenance. Returns
   * false when no such variant exists.
   */
  async recordCost(
    variantId: string,
    cost: VariantCost | null,
    actorUserId: string
  ): Promise<boolean> {
    const result = await this.repository.update(
      { id: variantId },
      {
        netUnitCost: cost ? cost.netUnitCost : null,
        costCurrency: cost ? cost.currency : null,
        costUpdatedAt: new Date(),
        costUpdatedByUserId: actorUserId,
      }
    );
    return (result.affected ?? 0) > 0;
  }

  /**
   * Fill-when-NULL bulk cost write (#3588): one statement, atomic with the
   * "is it still empty" test, so a concurrent operator edit is never clobbered.
   * Ids that exist but already carry a cost are reported as skipped; ids with
   * no row as not found.
   */
  async fillCostIfAbsent(
    variantIds: readonly string[],
    cost: VariantCost,
    actorUserId: string
  ): Promise<{ filled: string[]; skippedAlreadySet: string[]; notFound: string[] }> {
    const ids = Array.from(new Set(variantIds));
    if (ids.length === 0) {
      return { filled: [], skippedAlreadySet: [], notFound: [] };
    }

    const result = (await this.repository.query(
      `UPDATE "product_variants"
          SET "netUnitCost" = $2::numeric,
              "costCurrency" = $3,
              "costUpdatedAt" = now(),
              "costUpdatedByUserId" = $4,
              "updatedAt" = now()
        WHERE "id" = ANY($1::text[])
          AND "netUnitCost" IS NULL
    RETURNING "id"`,
      [ids, cost.netUnitCost, cost.currency, actorUserId]
    )) as unknown;

    // Same driver reply shape as fillPhysicalDimensionsIfAbsent.
    const outer = Array.isArray(result) ? result : [];
    const returned: unknown[] = Array.isArray(outer[0]) ? outer[0] : outer;
    const filled = returned
      .map((row) => (row as { id?: unknown }).id)
      .filter((id): id is string => typeof id === 'string');
    const filledSet = new Set(filled);

    const rest = ids.filter((id) => !filledSet.has(id));
    if (rest.length === 0) {
      return { filled, skippedAlreadySet: [], notFound: [] };
    }
    const existing = await this.repository.find({ where: { id: In(rest) }, select: { id: true } });
    const existingSet = new Set(existing.map((e) => e.id));
    return {
      filled,
      skippedAlreadySet: rest.filter((id) => existingSet.has(id)),
      notFound: rest.filter((id) => !existingSet.has(id)),
    };
  }

  /**
   * Record a per-variant tax-rate override (#2054). Written only by a master
   * that keys tax per variant; a product-keyed master never calls this, which
   * is what leaves the override genuinely absent rather than read-as-empty.
   */
  async recordTaxRate(variantId: string, rate: StoredTaxRate): Promise<void> {
    await this.repository.update(
      { id: variantId },
      {
        taxRate: rate.code,
        taxRateCountry: rate.countryIso2,
        taxRateReadAt: rate.readAt,
        taxRateUnknownReason: rate.unknownReason ?? null,
      }
    );
  }

  /**
   * Drop a per-variant override (#2054 review).
   *
   * All three columns go back to null, which is the same state a variant that
   * was never read carries - and that is the point: an absent override means
   * "resolve through the product", while `{ taxRate: null, taxRateReadAt: <now> }`
   * would mean "asked, and this variant has no rate", i.e. the `no-rate` state
   * an operator surface renders as a gap.
   */
  async clearTaxRate(variantId: string): Promise<void> {
    await this.repository.update(
      { id: variantId },
      { taxRate: null, taxRateCountry: null, taxRateReadAt: null, taxRateUnknownReason: null }
    );
  }

  async findTaxRate(variantId: string): Promise<StoredTaxRate | null> {
    const row = await this.repository.findOne({
      where: { id: variantId },
      select: {
        id: true,
        taxRate: true,
        taxRateCountry: true,
        taxRateReadAt: true,
        taxRateUnknownReason: true,
      },
    });
    if (!row) return null;
    return {
      code: row.taxRate,
      countryIso2: row.taxRateCountry,
      readAt: row.taxRateReadAt,
      unknownReason: readTaxRateUnknownReason(row.taxRateUnknownReason),
    };
  }
}
