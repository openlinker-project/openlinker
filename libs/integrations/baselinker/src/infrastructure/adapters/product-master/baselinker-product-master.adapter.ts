/**
 * Base Product Master Adapter
 *
 * Implements the READ side of `ProductMasterPort` over one Base catalogue. Base is
 * never written to: every write throws `BaselinkerNotSupportedException`, and the
 * HTTP client can only express `get*` methods.
 *
 * Also implements three guard-only rungs, never advertised in the manifest:
 *   - `BulkProductReader` - a sweep page of 100 products costs one call for the
 *     products and one per 100 variants.
 *   - `ProductTaxRateReader` - Base keys the rate on the product.
 *   - `OpeningStockReader` - the quantity a new shop product opens with (#4710). It is
 *     read when that product is created and never again: this is no stock sync.
 *   - `BundleReader` - the composition of a Base bundle (#4770). A component OpenLinker
 *     cannot use as Base states it is reported as `MasterBundleUnreadableError`.
 *
 * `ModifiedProductLister` is not implemented: `getInventoryProductsList` has no
 * "changed since" filter, so changes are found by the full sweep.
 *
 * Variants: a Base variant is a product row with its own id, SKU, EAN, price,
 * photos and features, so each is read by its own id. A product with no variants
 * gets one synthetic variant keyed `product:<id>`.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters/product-master
 * @implements {ProductMasterPort}
 */
import type {
  BulkProductReader,
  BundleReader,
  Category,
  ExternalBundleComposition,
  OpeningStockReader,
  Product,
  ProductCreate,
  ProductFilters,
  ProductMasterPort,
  ProductTaxRateReader,
  ProductUpdate,
  ProductVariant,
  ProductVariantCreate,
  ReadOpeningStockInput,
  ReadProductTaxRateInput,
  TaxRateResolution,
} from '@openlinker/core/products';
import { MasterBundleUnreadableError } from '@openlinker/core/products';
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';

import { BASELINKER_LIST_PAGE_SIZE } from '../../../baselinker.constants';
import { BaselinkerNetworkError } from '../../../domain/exceptions/baselinker-network.error';
import { BaselinkerNotMappedException } from '../../../domain/exceptions/baselinker-not-mapped.exception';
import { BaselinkerNotSupportedException } from '../../../domain/exceptions/baselinker-not-supported.exception';
import { baselinkerEntries, sumBaselinkerNumbers } from '../../../domain/policies/baselinker-wire.policy';
import type { BaselinkerProduct } from '../../../domain/types/baselinker-api.types';
import type { BaselinkerResolvedConfig } from '../../../domain/types/baselinker-config.types';
import type { BaselinkerHttpClient } from '../../http/baselinker-http-client';
import {
  baselinkerCategoryDirectory,
  baselinkerCategoryPath,
} from '../../mappers/baselinker-category.mapper';
import {
  buildSyntheticVariantExternalId,
  mapBaselinkerProduct,
  mapBaselinkerSimpleVariant,
  mapBaselinkerVariant,
  mapBaselinkerVariantAttributes,
  type BaselinkerMapContext,
} from '../../mappers/baselinker-product.mapper';
import { baselinkerBundleComponentIds, mapBaselinkerBundle } from '../../mappers/baselinker-bundle.mapper';
import { mapBaselinkerTaxRate } from '../../mappers/baselinker-tax-rate.mapper';
import {
  baselinkerVariantIds,
  isMainProduct,
  type BaselinkerProductReader,
} from '../../readers/baselinker-product.reader';
import type { BaselinkerReferenceReader } from '../../readers/baselinker-reference.reader';

const DEFAULT_WINDOW = 100;

export class BaselinkerProductMasterAdapter
  implements
    ProductMasterPort,
    BulkProductReader,
    ProductTaxRateReader,
    OpeningStockReader,
    BundleReader
{
  private readonly logger = new Logger(BaselinkerProductMasterAdapter.name);

  constructor(
    private readonly client: BaselinkerHttpClient,
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly products: BaselinkerProductReader,
    private readonly references: BaselinkerReferenceReader,
    private readonly config: BaselinkerResolvedConfig,
    private readonly connectionId: string,
  ) {}

  // ─── Enumeration ───────────────────────────────────────────────────────────

  listExternalIds(filters?: { limit?: number; offset?: number }): Promise<string[]> {
    return this.listWindow(filters?.offset ?? 0, filters?.limit ?? DEFAULT_WINDOW);
  }

  /**
   * One caller window over Base's fixed pages of 1000. Base lists main products
   * only unless `include_variants` is asked for, so the rows are the catalogue.
   */
  private async listWindow(offset: number, limit: number, name?: string): Promise<string[]> {
    const firstPage = Math.floor(offset / BASELINKER_LIST_PAGE_SIZE) + 1;
    const skip = offset % BASELINKER_LIST_PAGE_SIZE;
    const ids: string[] = [];
    for (let page = firstPage; ids.length < skip + limit; page += 1) {
      const { products } = await this.client.call('getInventoryProductsList', {
        inventory_id: this.config.inventoryId,
        page,
        filter_sort: 'id ASC',
        ...(name === undefined ? {} : { filter_name: name }),
      });
      if (typeof products !== 'object' || products === null) {
        // An unreadable page must not read as the end of the catalogue.
        throw new BaselinkerNetworkError('Base returned no product list');
      }
      const rows = baselinkerEntries(products);
      ids.push(...rows.map(([id]) => id));
      if (rows.length < BASELINKER_LIST_PAGE_SIZE) {
        break;
      }
    }
    return ids.slice(skip, skip + limit);
  }

  // ─── Bulk prefetch ─────────────────────────────────────────────────────────

  /**
   * Warms the products of a page, their variants and the three reference tables.
   * Best effort: whatever was not warmed is read per product, and an id Base did
   * not return is left for its own read to report as deleted.
   */
  async prefetchProducts(externalIds: readonly string[]): Promise<void> {
    try {
      const products = await this.products.readMany(externalIds);
      await this.products.readMany([...products.values()].flatMap(baselinkerVariantIds));
      await Promise.all([
        this.references.all('priceGroups'),
        this.references.all('categories'),
        this.references.all('manufacturers'),
      ]);
    } catch (error) {
      this.logger.warn(
        `Base bulk read failed for ${externalIds.length} product(s) ` +
          `(connection: ${this.connectionId}); reading them one by one: ${messageOf(error)}`,
      );
    }
  }

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async getProduct(productId: string): Promise<Product> {
    const externalId = await this.resolveExternalId(productId);
    const raw = await this.products.readProduct(externalId, productId);
    return { ...(await this.toProduct(externalId, raw)), id: productId };
  }

  async getProducts(filters?: ProductFilters): Promise<Product[]> {
    if (filters?.categoryIds !== undefined && filters.categoryIds.length > 0) {
      throw new BaselinkerNotSupportedException('getProducts filter "categoryIds"');
    }
    if (filters?.status !== undefined) {
      throw new BaselinkerNotSupportedException('getProducts filter "status"');
    }
    const name = filters?.query?.trim();
    const externalIds =
      filters?.externalIds ??
      (await this.listWindow(
        filters?.offset ?? 0,
        filters?.limit ?? DEFAULT_WINDOW,
        name === '' ? undefined : name,
      ));
    const rows = [...(await this.products.readMany(externalIds))].filter(([, row]) =>
      isMainProduct(row),
    );
    if (rows.length === 0) {
      return [];
    }

    const internalIds = await this.identifierMapping.batchGetOrCreateInternalIds(
      rows.map(([externalId]) => ({
        entityType: CORE_ENTITY_TYPE.Product,
        externalId,
        connectionId: this.connectionId,
      })),
    );
    const products: Product[] = [];
    for (const [externalId, raw] of rows) {
      const id = internalIds.get(`${externalId}:${this.connectionId}`);
      if (id === undefined) {
        this.logger.warn(`No internal id for Base product ${externalId} (connection: ${this.connectionId})`);
        continue;
      }
      products.push({ ...(await this.toProduct(externalId, raw)), id });
    }
    return products;
  }

  searchProducts(query: string, filters?: ProductFilters): Promise<Product[]> {
    return this.getProducts({ ...filters, query });
  }

  async getProductVariants(productId: string): Promise<ProductVariant[]> {
    const externalId = await this.resolveExternalId(productId);
    const product = await this.products.readProduct(externalId, productId);
    const ctx = await this.mapContext();
    const rows = await this.products.readVariants(product);
    const attributes = mapBaselinkerVariantAttributes(product, rows, ctx.language, this.config);

    const mapped =
      rows.size === 0
        ? new Map([
            [
              buildSyntheticVariantExternalId(externalId),
              mapBaselinkerSimpleVariant(product, productId, ctx),
            ],
          ])
        : new Map(
            [...rows].map(([id, row]) => [
              id,
              mapBaselinkerVariant(row, product, productId, ctx, attributes.get(id) ?? null),
            ]),
          );

    const internalIds = await this.identifierMapping.batchGetOrCreateInternalIds(
      [...mapped.keys()].map((variantExternalId) => ({
        entityType: CORE_ENTITY_TYPE.ProductVariant,
        externalId: variantExternalId,
        connectionId: this.connectionId,
        context: {
          parentEntityType: CORE_ENTITY_TYPE.Product,
          parentInternalId: productId,
          metadata: { variantExternalId },
        },
      })),
    );

    const variants: ProductVariant[] = [];
    for (const [variantExternalId, variant] of mapped) {
      const id = internalIds.get(`${variantExternalId}:${this.connectionId}`);
      if (id === undefined) {
        this.logger.warn(
          `No internal id for Base variant ${variantExternalId} (connection: ${this.connectionId})`,
        );
        continue;
      }
      variants.push({ ...variant, id });
    }
    return variants;
  }

  /**
   * The rate of the main product. Base's variants carry the same field, and no
   * catalogue seen so far states a different rate on one, so
   * `readsTaxRatePerVariant` is not declared.
   */
  async readProductTaxRate(input: ReadProductTaxRateInput): Promise<TaxRateResolution> {
    const externalId = await this.resolveExternalId(input.productId);
    const raw = await this.products.readProduct(externalId, input.productId);
    return mapBaselinkerTaxRate(raw.tax_rate);
  }

  /**
   * Stock of every warehouse of the catalogue, less what Base has reserved for orders.
   * A variant is a product row of its own; a product without variants answers from its
   * own row, whose synthetic variant id is no Base id.
   */
  async readOpeningStock(input: ReadOpeningStockInput): Promise<number | null> {
    const externalId = await this.resolveExternalId(input.productId);
    const product = await this.products.readProduct(externalId, input.productId);
    const variants = await this.products.readVariants(product);
    let row: BaselinkerProduct | undefined = product;
    if (variants.size > 0) {
      const mappings = await this.identifierMapping.getExternalIds(
        CORE_ENTITY_TYPE.ProductVariant,
        input.variantId,
      );
      const variantId = mappings.find((m) => m.connectionId === this.connectionId)?.externalId;
      row = variantId === undefined ? undefined : variants.get(variantId);
    }
    const stock = sumBaselinkerNumbers(row?.stock);
    return stock === null
      ? null
      : Math.max(0, Math.floor(stock - (sumBaselinkerNumbers(row?.reservations) ?? 0)));
  }

  /**
   * The composition of a Base bundle, or `null` for an ordinary product. Takes the Base
   * id, as `BundleReader` requires. The components are read in one call; a bundle whose
   * components cannot all be used is refused as a whole, never shortened.
   */
  async readBundleComposition(externalProductId: string): Promise<ExternalBundleComposition | null> {
    const bundle = await this.products.readProduct(externalProductId, externalProductId);
    const components = await this.products.readMany(baselinkerBundleComponentIds(bundle));
    const read = mapBaselinkerBundle(bundle, components);
    switch (read.kind) {
      case 'not-a-bundle':
        return null;
      case 'bundle':
        return read.composition;
      case 'unreadable':
        throw new MasterBundleUnreadableError(
          externalProductId,
          this.connectionId,
          read.componentIds,
          read.detail,
        );
    }
  }

  /**
   * The product's category as one path, root to leaf. A path that cannot be
   * completed yields `[]`, never a shortened path.
   */
  async getProductCategories(productId: string): Promise<Category[]> {
    const externalId = await this.resolveExternalId(productId);
    const raw = await this.products.readProduct(externalId, productId);
    return this.categoryPath(externalId, raw);
  }

  async getCategories(): Promise<Category[]> {
    return baselinkerCategoryDirectory(await this.references.all('categories'));
  }

  // ─── Not supported ─────────────────────────────────────────────────────────

  createProduct(_product: ProductCreate): Promise<Product> {
    return Promise.reject(new BaselinkerNotSupportedException('createProduct'));
  }

  updateProduct(_productId: string, _product: ProductUpdate): Promise<Product> {
    return Promise.reject(new BaselinkerNotSupportedException('updateProduct'));
  }

  deleteProduct(_productId: string): Promise<void> {
    return Promise.reject(new BaselinkerNotSupportedException('deleteProduct'));
  }

  upsertProductVariant(_productId: string, _variant: ProductVariantCreate): Promise<ProductVariant> {
    return Promise.reject(new BaselinkerNotSupportedException('upsertProductVariant'));
  }

  assignCategories(_productId: string, _categoryIds: string[]): Promise<void> {
    return Promise.reject(new BaselinkerNotSupportedException('assignCategories'));
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private async toProduct(externalId: string, raw: BaselinkerProduct): Promise<Omit<Product, 'id'>> {
    const ctx = await this.mapContext();
    const manufacturer = raw.manufacturer_id
      ? await this.references.find('manufacturers', String(raw.manufacturer_id))
      : undefined;
    const path = await this.categoryPath(externalId, raw);
    return {
      ...mapBaselinkerProduct(raw, externalId, ctx, manufacturer?.name.trim() || null),
      ...(path.length === 0
        ? {}
        : { categoryBreadcrumb: path.map(({ id, name }) => ({ id, name })) }),
    };
  }

  private async mapContext(): Promise<BaselinkerMapContext> {
    const { priceGroupId, language } = this.config;
    const group = await this.references.find('priceGroups', String(priceGroupId));
    return { priceGroupId, language, currency: group?.currency?.trim() || null };
  }

  private async categoryPath(externalId: string, raw: BaselinkerProduct): Promise<Category[]> {
    if (!raw.category_id) {
      return [];
    }
    const leafId = String(raw.category_id);
    const path = baselinkerCategoryPath(await this.references.holding('categories', leafId), leafId);
    if (path === null) {
      this.logger.warn(
        `Base product ${externalId}: the path of category ${leafId} is incomplete, ` +
          `so it syncs without a category (connection: ${this.connectionId})`,
      );
    }
    return path ?? [];
  }

  private async resolveExternalId(productId: string): Promise<string> {
    const mappings = await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, productId);
    const mapping = mappings.find((m) => m.connectionId === this.connectionId);
    if (mapping === undefined) {
      throw new BaselinkerNotMappedException(productId, this.connectionId);
    }
    return mapping.externalId;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
