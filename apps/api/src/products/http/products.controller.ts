/**
 * Products Controller
 *
 * HTTP REST API endpoints for product and variant read operations. Provides
 * paginated listing, detail views with external ID enrichment, and variant
 * search capabilities.
 *
 * Routes are split across two controllers because product routes live under
 * /products while variant search lives under /variants.
 *
 * @module apps/api/src/products/http
 */
import {
  Controller,
  Get,
  Query,
  Param,
  HttpCode,
  HttpStatus,
  Inject,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { Response } from 'express';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  IProductsService,
  type IBundleDefinitionService,
  TAX_RATE_JOURNAL_SERVICE_TOKEN,
  ITaxRateJournalService,
  resolveVariantDefaultImages,
} from '@openlinker/core/products';
import {
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  CORE_ENTITY_TYPE,
} from '@openlinker/core/identifier-mapping';
import type {
  Product,
  ProductVariant,
  ProductListFilters,
  ProductVariantListFilters,
  ProductListSort,
  TaxRateJournalEntry,
} from '@openlinker/core/products';
import { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import {
  AVAILABILITY_SERVICE_TOKEN,
  IAvailabilityService,
  IInventoryQueryService,
  INVENTORY_QUERY_SERVICE_TOKEN,
  MAX_STOCK_VIEW_VARIANT_IDS,
  type PromisableQuantity,
} from '@openlinker/core/inventory';
import {
  IOfferMappingsService,
  OFFER_MAPPINGS_SERVICE_TOKEN,
  IShopProductMappingsService,
  SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN,
} from '@openlinker/core/listings';
import type { ProductListingsCoverage } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';
import { ProductImageProxyService } from '../application/services/product-image-proxy.service';
import { variantImageProxyPaths } from './product-image-path';
import { ListProductsQueryDto } from './dto/list-products-query.dto';
import { CountProductsQueryDto } from './dto/count-products-query.dto';
import { CountProductVariantsQueryDto } from './dto/count-product-variants-query.dto';
import { PaginatedTotalResponseDto } from '../../common/dto/paginated-total-response.dto';
import { codedHttpError } from '../../common/errors/coded-http.exception';
import {
  productImageNotFound,
  productImageNotReady,
  productNotFound,
  productVariantImageNotFound,
  productVariantNotFound,
} from './products-errors';
import { RATE_LIMIT_BUSY_RETRY_AFTER_SECONDS } from '../../common/filters/rate-limit-busy.filter';
import { ListProductVariantsQueryDto } from './dto/list-product-variants-query.dto';
import {
  ProductResponseDto,
  type BundleComponentRefDto,
  type ProductBundleSummaryDto,
} from './dto/product-response.dto';
import type { ProductVariantResponseDto } from './dto/product-variant-response.dto';
import { ProductVariantSummaryResponseDto } from './dto/product-variant-summary-response.dto';
import { PaginatedProductsResponseDto } from './dto/paginated-products-response.dto';
import { PaginatedProductVariantsResponseDto } from './dto/paginated-product-variants-response.dto';
import type { ExternalIdMappingDto } from './dto/external-id-mapping.dto';
import type { ProductListingsCoverageDto } from './dto/product-listings-coverage.dto';
import type { TaxRateJournalEntryResponseDto } from './dto/tax-rate-journal-entry-response.dto';
import { TaxRateJournalResponseDto } from './dto/tax-rate-journal-entry-response.dto';
import { AnyRole } from '../../auth/decorators/any-role.decorator';

const MAX_VARIANTS_IN_DETAIL = 100;

interface ProductAtp {
  availableToPromise: number | null;
  provenance: 'computed' | 'authority' | 'unknown';
}

// Cap on the number of connection ids accepted through the `unlistedOn` CSV
// (#1720) - the realistic marketplace-connection count is single digits.
const MAX_UNLISTED_ON_CONNECTION_IDS = 20;

// Connection ids are UUIDs (connections.id). Validating the shape here keeps
// garbage input out of the repository's `::uuid[]` cast (a non-UUID string
// would otherwise surface as a Postgres 22P02 error / HTTP 500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The image galleries of the products a page of variants belongs to, in ONE
 * read. Skipped entirely when every variant carries pictures of its own - the
 * product's are then never consulted.
 */
async function loadProductImages(
  productsService: IProductsService,
  variants: readonly ProductVariant[]
): Promise<Map<string, readonly string[] | null>> {
  const ids = [
    ...new Set(variants.filter((v) => (v.images?.length ?? 0) === 0).map((v) => v.productId)),
  ];
  if (ids.length === 0) return new Map();
  const products = await productsService.getProductsByIds(ids);
  return new Map(products.map((p) => [p.id, p.images]));
}

/** A picture that must wait for the shop: the client may ask again after the hint. */
function refuseNotReady(response: Response, index: string): never {
  response.setHeader('Retry-After', String(RATE_LIMIT_BUSY_RETRY_AFTER_SECONDS));
  throw productImageNotReady(index);
}

/** Headers for an image streamed through the proxy routes. */
function sendImage(response: Response, image: { bytes: Buffer; contentType: string }): void {
  response.setHeader('Content-Type', image.contentType);
  response.setHeader('Content-Length', String(image.bytes.byteLength));
  // Private: the route is behind auth, so a shared cache must not keep it.
  // An hour is long enough to spare the shop a request per table render and
  // short enough that a replaced photo appears without a hard refresh.
  response.setHeader('Cache-Control', 'private, max-age=3600');
  // Belt-and-braces beside the service's own raster allow-list: stops a
  // mislabelled body being sniffed into HTML by a browser that ignores the
  // declared Content-Type.
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(image.bytes);
}

/**
 * Shared variant-to-DTO mapper.
 *
 * Timestamps are optional on the ProductVariant interface because adapters
 * produce pre-persistence variants. In these controllers the variant is always
 * repository-sourced (see ProductVariantRepository#toDomain), so timestamps are
 * guaranteed present — non-null assertion crashes loudly if the invariant ever
 * breaks, which is preferable to silently emitting a 1970 epoch date.
 */
function variantToDto(
  variant: ProductVariant,
  productImages: readonly string[] | null | undefined
): ProductVariantResponseDto {
  return {
    id: variant.id,
    productId: variant.productId,
    sku: variant.sku,
    attributes: variant.attributes,
    ean: variant.ean ?? null,
    gtin: variant.gtin ?? null,
    // Optional on the domain entity (adapters may omit on construction);
    // normalised to `null` at the wire boundary so the FE sees a consistent
    // nullable shape.
    price: variant.price ?? null,
    images: variant.images ?? null,
    // Proxy paths over the RESOLVED list (own images, else the product's), so
    // a browser never needs a shop url and the index it holds is the index the
    // variant image route resolves.
    ...variantImageProxyPaths(variant, productImages),
    // #2255 — the variant's own OVERRIDE, and only that. An absent override
    // means the product's rate applies, which the table renders as "inherited"
    // rather than as a gap; conflating the two would send the operator to fix
    // the wrong record.
    taxRate: variant.taxRate ?? null,
    taxRateCountry: variant.taxRateCountry ?? null,
    taxRateReadAt: variant.taxRateReadAt?.toISOString() ?? null,
    taxRateUnknownReason: variant.taxRateUnknownReason ?? null,
    createdAt: variant.createdAt!.toISOString(),
    updatedAt: variant.updatedAt!.toISOString(),
    isStale: variant.isStale ?? false,
    staleAt: variant.staleAt?.toISOString() ?? null,
  };
}

/**
 * Shared journal-entry-to-DTO mapper (#2250).
 *
 * `frozen` is optional on the observation type (a `shop` reading has no such
 * concept) and is normalised to `false` at the wire boundary, matching what the
 * column stores.
 */
function toTaxRateJournalEntryDto(entry: TaxRateJournalEntry): TaxRateJournalEntryResponseDto {
  return {
    id: entry.id,
    productId: entry.productId,
    variantId: entry.variantId,
    connectionId: entry.connectionId,
    origin: entry.origin,
    taxRate: entry.taxRate,
    frozen: entry.frozen ?? false,
    observedAt: entry.observedAt.toISOString(),
    createdAt: entry.createdAt.toISOString(),
  };
}

/**
 * The one DTO-to-filters mapping the variant lists have (#2957 review round 5,
 * I5).
 *
 * Shared by all four variant routes - `GET /products/:productId/variants` and
 * its `/count`, `GET /variants/search` and its `/count` - so a count cannot
 * apply a different filter set than the page it accompanies. Before this the
 * literal was written four times, identical only because
 * `ListProductVariantsQueryDto` happens to carry nothing beyond `search`.
 *
 * `productId` is a path parameter rather than a query field, so it is passed
 * separately; the search-scoped routes omit it and read across every product.
 */
function toProductVariantFilters(
  query: CountProductVariantsQueryDto,
  productId?: string
): ProductVariantListFilters {
  return productId === undefined ? { search: query.search } : { productId, search: query.search };
}

@ApiBearerAuth()
@ApiTags('products')
@Controller('products')
export class ProductsController {
  private readonly logger = new Logger(ProductsController.name);

  constructor(
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IdentifierMappingPort,
    @Inject(INVENTORY_QUERY_SERVICE_TOKEN)
    private readonly inventoryQuery: IInventoryQueryService,
    // #3621 - the list's available-to-promise column reads the availability
    // seam, never the buffer helpers (no-direct-buffer-read.spec.ts).
    @Inject(AVAILABILITY_SERVICE_TOKEN)
    private readonly availability: IAvailabilityService,
    @Inject(OFFER_MAPPINGS_SERVICE_TOKEN)
    private readonly offerMappings: IOfferMappingsService,
    @Inject(SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN)
    private readonly shopProductMappings: IShopProductMappingsService,
    // #2250 - the provenance read. A plain query through the context's own
    // service interface; no new service and no new context for a read.
    @Inject(TAX_RATE_JOURNAL_SERVICE_TOKEN)
    private readonly taxRateJournal: ITaxRateJournalService,
    // #3340 follow-up — a concrete class, not a token: the proxy is an
    // interface-layer concern with one implementation and no port, exactly
    // like the trust-panel services one directory over.
    private readonly productImages: ProductImageProxyService,
    // #3624 - which listed products are bundles, for the list's bundle marks.
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundleDefinitions: IBundleDefinitionService
  ) {}

  @AnyRole()
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List products',
    description:
      'Returns a paginated list of products. Supports search by name or SKU. ' +
      'Set `?withTotal=false` to get the page WITHOUT its total: the `total` field is omitted entirely (never `0`) and the count this list cannot serve from an index is skipped. Fetch the number separately from `GET /products/count` (#2944).',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated product list',
    type: PaginatedProductsResponseDto,
  })
  async listProducts(@Query() query: ListProductsQueryDto): Promise<PaginatedProductsResponseDto> {
    // Only what this handler reads directly. Every FILTER now travels through
    // `toProductListFilters`, so re-listing them here would be a third place
    // the DTO's field names appear and a third place they can drift.
    const { sort, dir, withTotal, limit = 20, offset = 0 } = query;

    const sortSpec: ProductListSort | undefined = sort
      ? { field: sort, dir: dir ?? 'desc' }
      : undefined;
    const filters = this.toProductListFilters(query);

    // `?withTotal=false` skips the COUNT entirely and the response OMITS
    // `total` rather than reporting 0 (#2944) - an absent total and a genuine
    // zero must stay distinguishable, or a client renders "0 products" for a
    // number it simply did not ask for. The second stage is `/products/count`.
    // Two branches rather than one `total?: number` local, so the response
    // literally does not carry the key when it was not asked for - see the
    // same note in `orders.controller.ts`.
    let rows: Product[];
    let total: number | undefined;
    let omitTotal = false;
    if (withTotal === false) {
      rows = await this.productsService.listProductRows(filters, { limit, offset }, sortSpec);
      omitTotal = true;
    } else {
      const page = await this.productsService.listProducts(filters, { limit, offset }, sortSpec);
      rows = page.items;
      total = page.total;
    }

    const dtos = rows.map((p) => this.toProductDto(p));

    // Display enrichment (#1720): page-scoped cross-context reads composed
    // at the interface layer - stock aggregates (inventory), listings
    // coverage (listings), variant counts (products), and source external
    // ids (identifier mapping), all in parallel.
    if (rows.length > 0) {
      const ids = rows.map((p) => p.id);
      // ONE variants read for the page, shared by the ATP and the bundle marks.
      const pageVariants = this.productsService.getVariantsByProductIds(ids);
      // A rejection is handled inside each consumer's own try/catch; this keeps
      // an unobserved rejection from surfacing before either awaits it.
      pageVariants.catch(() => undefined);
      const [
        aggregates,
        offerCoverage,
        shopCoverage,
        variantCounts,
        staleVariantCounts,
        externalIdLists,
        atpByProduct,
        bundleByProduct,
        usedInBundles,
        withPackingSteps,
      ] = await Promise.all([
        this.inventoryQuery.getProductStockAggregates(ids),
        this.offerMappings.countListedVariantsByProducts(ids),
        // Shop-destination coverage (#1838 follow-up fix): a product published
        // to a WooCommerce connection previously showed no coverage indication
        // because only Offer mappings fed this pipeline.
        this.shopProductMappings.countListedVariantsByProducts(ids),
        this.productsService.getVariantCountsByProductIds(ids),
        // #2447 — the list-row "deleted at source" badge. Paired with
        // variantCount below so the FE can tell "some" stale apart from "all".
        this.productsService.getStaleVariantCountsByProductIds(ids),
        Promise.all(
          ids.map((id) => this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, id))
        ),
        // #3621 - ONE batched read for the whole page, never per product.
        this.resolveProductAtp(ids, pageVariants),
        this.resolveBundleMarks(ids, pageVariants),
        this.resolveUsedInBundlesCounts(pageVariants),
        // ONE EXISTS query for the page (#4363): the packing-steps marker, no per-row read.
        this.productsService.getProductIdsWithPackingSteps(ids),
      ]);

      const aggregateByProduct = new Map(aggregates.map((a) => [a.productId, a]));
      const coverageByProduct = new Map<string, ProductListingsCoverageDto[]>();
      for (const row of [...offerCoverage, ...shopCoverage]) {
        const list = coverageByProduct.get(row.productId) ?? [];
        list.push(this.toCoverageDto(row));
        coverageByProduct.set(row.productId, list);
      }

      dtos.forEach((dto, i) => {
        const aggregate = aggregateByProduct.get(dto.id);
        // Products with no inventory rows have no aggregate row - zero-fill
        // for display (no stock = 0 available / 0 reserved, never written).
        dto.totalAvailable = aggregate?.totalAvailable ?? 0;
        const atp = atpByProduct.get(dto.id) ?? { availableToPromise: null, provenance: 'unknown' as const };
        dto.availableToPromise = atp.availableToPromise;
        dto.atpProvenance = atp.provenance;
        dto.totalReserved = aggregate?.totalReserved ?? 0;
        dto.stockUpdatedAt = aggregate?.stockUpdatedAt
          ? aggregate.stockUpdatedAt.toISOString()
          : null;
        dto.variantCount = variantCounts.get(dto.id) ?? 0;
        dto.hasPackingSteps = withPackingSteps.has(dto.id);
        dto.staleVariantCount = staleVariantCounts.get(dto.id) ?? 0;
        dto.bundle = bundleByProduct.get(dto.id) ?? null;
        const usedInCount = usedInBundles?.get(dto.id);
        if (usedInBundles !== null) dto.usedInBundlesCount = usedInCount ?? 0;
        dto.listingsCoverage = coverageByProduct.get(dto.id) ?? [];
        dto.externalIds = externalIdLists[i].map((e) => this.toExternalIdDto(e));
      });
    }

    return {
      items: dtos,
      ...(omitTotal ? {} : { total }),
      limit,
      offset,
    };
  }

  /**
   * How many live bundles use each listed product as a component (#3935), from
   * one reverse lookup for the whole page. `null` when the read failed: a
   * missing chip is not a claim that the product is in no bundle.
   */
  private async resolveUsedInBundlesCounts(
    pageVariants: Promise<ProductVariant[]>
  ): Promise<Map<string, number> | null> {
    try {
      const variants = await pageVariants;
      const definitions = await chunkedRead(
        variants.map((v) => v.id),
        (ids) => this.bundleDefinitions.findCurrentContainingComponents(ids)
      );
      const productByVariant = new Map(variants.map((v) => [v.id, v.productId]));
      const bundlesByProduct = new Map<string, Set<string>>();
      for (const definition of definitions) {
        for (const component of definition.components) {
          const productId = productByVariant.get(component.variantId);
          if (productId === undefined) continue;
          const set = bundlesByProduct.get(productId) ?? new Set<string>();
          set.add(definition.variantId);
          bundlesByProduct.set(productId, set);
        }
      }
      return new Map([...bundlesByProduct].map(([id, set]) => [id, set.size]));
    } catch (error) {
      this.logger.error(
        'product_list_used_in_bundles_failed - listing without the in-bundle count',
        (error as Error).stack
      );
      return null;
    }
  }

  /**
   * Which products on the page are bundles, and what limits them (#3624).
   * Page-scoped, batched reads only. A failed read degrades to "no marks" and
   * logs: the list must stay usable, and a missing mark is not a claim.
   */
  private async resolveBundleMarks(
    productIds: readonly string[],
    pageVariants: Promise<ProductVariant[]>
  ): Promise<Map<string, ProductBundleSummaryDto>> {
    const marks = new Map<string, ProductBundleSummaryDto>();
    try {
      const variants = await pageVariants;
      const definitions = await chunkedRead(
        variants.map((v) => v.id),
        (ids) => this.bundleDefinitions.findCurrentByVariantIds(ids)
      );
      if (definitions.length === 0) {
        return marks;
      }
      const productByVariant = new Map(variants.map((v) => [v.id, v.productId]));
      const componentIds = [
        ...new Set(definitions.flatMap((d) => d.components.map((c) => c.variantId))),
      ];
      // A page can carry far more component variants than one IN-list should:
      // chunk at the same cap resolveProductAtp uses.
      const [availability, componentVariants] = await Promise.all([
        chunkedRead(componentIds, (ids) => this.inventoryQuery.getAvailabilityByVariantIds(ids)),
        chunkedRead(componentIds, (ids) => this.productsService.getVariantsByIds(ids)),
      ]);
      const products = await chunkedRead(
        [...new Set(componentVariants.map((v) => v.productId))],
        (ids) => this.productsService.getProductsByIds(ids)
      );
      const nameByProduct = new Map(products.map((p) => [p.id, p.name]));
      const variantById = new Map(componentVariants.map((v) => [v.id, v]));
      const atpByVariant = new Map<string, number | null>(
        availability.map((a) => [a.productVariantId, a.availableToPromise])
      );
      const ref = (variantId: string): BundleComponentRefDto => {
        const variant = variantById.get(variantId);
        return {
          variantId,
          name: variant === undefined ? null : nameByProduct.get(variant.productId) ?? null,
          sku: variant?.sku ?? null,
        };
      };
      for (const definition of definitions) {
        const productId = productByVariant.get(definition.variantId);
        if (productId === undefined) {
          continue;
        }
        let limitedBy: BundleComponentRefDto | null = null;
        let unknownComponent: BundleComponentRefDto | null = null;
        let fewest = Number.POSITIVE_INFINITY;
        for (const component of definition.components) {
          const atp = atpByVariant.get(component.variantId) ?? null;
          if (atp === null) {
            unknownComponent ??= ref(component.variantId);
            continue;
          }
          const supported = Math.floor(atp / component.quantity);
          if (supported < fewest) {
            fewest = supported;
            limitedBy = ref(component.variantId);
          }
        }
        marks.set(productId, {
          variantId: definition.variantId,
          componentCount: definition.components.length,
          limitedBy: unknownComponent === null ? limitedBy : null,
          unknownComponent,
        });
      }
    } catch (error) {
      this.logger.error(
        `product_list_bundle_marks_failed products=${String(productIds.length)} - listing without bundle marks`,
        (error as Error).stack
      );
    }
    return marks;
  }

  /**
   * Product-level available-to-promise for one page (#3621): the sum of its
   * variants' global-scope ATP, from one variants read and one availability
   * read for the whole page.
   *
   * **`null` is never a zero.** One unknown variant makes the product unknown
   * (a sum over a partly-unknown set would assert a figure OpenLinker cannot
   * stand behind), and so does a product with no variants (its stock is not
   * variant-keyed, so this read cannot speak for it). A failed read degrades
   * the whole page to unknown rather than failing the product list.
   */
  private async resolveProductAtp(
    productIds: readonly string[],
    pageVariants: Promise<ProductVariant[]>
  ): Promise<Map<string, ProductAtp>> {
    const result = new Map<string, ProductAtp>();
    const unknown: ProductAtp = { availableToPromise: null, provenance: 'unknown' };
    try {
      const variants = await pageVariants;
      const variantIds = variants.map((v) => v.id);
      // Chunked at the same 200-id cap the stock view and the availability
      // endpoint use, run sequentially: a page of 100 products can carry far
      // more variants than that, and one unbounded IN-list is what the cap
      // exists to prevent. Any failed chunk degrades the WHOLE page (below).
      const promisable: PromisableQuantity[] = [];
      for (let i = 0; i < variantIds.length; i += MAX_STOCK_VIEW_VARIANT_IDS) {
        promisable.push(
          ...(await this.availability.getPromisableQuantities({
            variantIds: variantIds.slice(i, i + MAX_STOCK_VIEW_VARIANT_IDS),
            scope: { kind: 'global' },
          }))
        );
      }
      const atpByVariant = new Map(promisable.map((p) => [p.productVariantId, p]));
      const variantsByProduct = new Map<string, ProductVariant[]>();
      for (const variant of variants) {
        const list = variantsByProduct.get(variant.productId) ?? [];
        list.push(variant);
        variantsByProduct.set(variant.productId, list);
      }

      for (const productId of productIds) {
        const productVariants = variantsByProduct.get(productId) ?? [];
        const answers = productVariants.map((v) => atpByVariant.get(v.id));
        if (
          productVariants.length === 0 ||
          answers.some((a) => a === undefined || a.quantity === null)
        ) {
          result.set(productId, unknown);
          continue;
        }
        const total = answers.reduce((sum, a) => sum + (a?.quantity ?? 0), 0);
        const allAuthority = answers.every((a) => a?.provenance === 'authority');
        result.set(productId, {
          availableToPromise: total,
          provenance: allAuthority ? 'authority' : 'computed',
        });
      }
    } catch (error) {
      this.logger.error(
        `product_list_atp_read_failed products=${String(productIds.length)} - reporting unknown for the page`,
        (error as Error).stack
      );
      return new Map(productIds.map((id) => [id, unknown]));
    }
    return result;
  }

  @AnyRole()
  @Get('count')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Count products matching the filters',
    description:
      'The total for the same filters `GET /products` accepts, without a page. Paired with ' +
      '`GET /products?withTotal=false` so the list renders its rows without waiting for a count ' +
      'that cannot stop early (#2944). Takes no limit/offset/sort - the answer depends on the ' +
      'filters alone.',
  })
  @ApiResponse({ status: 200, description: 'Row count', type: PaginatedTotalResponseDto })
  async countProducts(@Query() query: CountProductsQueryDto): Promise<PaginatedTotalResponseDto> {
    // The SAME mapper the list uses (#2944 review): `OmitType` keeps the query
    // surfaces from drifting and `buildFilteredQuery` keeps the SQL from
    // drifting, and this closes the DTO-to-filters step in between.
    const total = await this.productsService.countProducts(this.toProductListFilters(query));
    return { total };
  }

  /**
   * The one DTO-to-filters mapping this list has (#2944 review).
   *
   * Shared by `GET /products` and `GET /products/count`, so the count cannot
   * apply a different filter set than the page. `sort` is deliberately absent:
   * unlike `/orders`, this list carries it as a separate argument rather than
   * as a filter field, so a count neither receives it nor needs to ignore it.
   */
  private toProductListFilters(
    query: CountProductsQueryDto & Partial<Pick<ListProductsQueryDto, 'sort' | 'dir'>>
  ): ProductListFilters {
    return {
      search: query.search,
      stock: query.stock,
      taxRateState: query.taxRateState,
      unlistedOnConnectionIds: this.parseUnlistedOn(query.unlistedOn),
      sourceConnectionId: query.connectionId,
      salesSpaceId: query.salesSpaceId,
      hideFullyStale: query.hideFullyStale,
      bundleFilter: query.bundles,
      productId: query.productId,
    };
  }

  /**
   * Split, trim, dedupe, and cap the `unlistedOn` CSV (#1720). Rejects
   * non-UUID entries with 400 so garbage never reaches the repository's
   * `::uuid[]` cast (which would surface as an HTTP 500).
   */
  private parseUnlistedOn(csv: string | undefined): readonly string[] | undefined {
    if (!csv) return undefined;
    const ids = [
      ...new Set(
        csv
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      ),
    ];
    if (ids.length === 0) return undefined;
    const invalid = ids.filter((id) => !UUID_RE.test(id));
    if (invalid.length > 0) {
      throw codedHttpError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        `unlistedOn must be a CSV of connection UUIDs; invalid entries: ${invalid.join(', ')}`,
        undefined,
        { fields: [{ path: 'unlistedOn', code: 'isUuid' }] }
      );
    }
    return ids.slice(0, MAX_UNLISTED_ON_CONNECTION_IDS);
  }

  private toCoverageDto(row: ProductListingsCoverage): ProductListingsCoverageDto {
    return {
      connectionId: row.connectionId,
      platformType: row.platformType,
      listedVariants: row.listedVariants,
    };
  }

  // Declared before @Get(':id') so /products/variants/:variantId is matched
  // by this handler rather than getProduct (which would treat 'variants' as
  // an invalid product ID). Nest's pattern matcher follows registration order,
  // so route ordering matters here.
  @AnyRole()
  @Get('variants/:variantId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get variant summary by internal variant ID',
    description:
      'Lightweight projection of a product variant — id, parent product id, SKU, EAN, optional name. Used by the listing-detail page (#464) to surface the linked variant inline next to the Internal ID row without forcing the FE to know the parent product first.',
  })
  @ApiParam({ name: 'variantId', description: 'Internal variant ID (e.g. ol_variant_...)' })
  @ApiResponse({
    status: 200,
    description: 'Variant summary',
    type: ProductVariantSummaryResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Variant not found' })
  async getVariantSummary(
    @Param('variantId') variantId: string
  ): Promise<ProductVariantSummaryResponseDto> {
    const variant = await this.productsService.getVariant(variantId);
    if (!variant) {
      throw productVariantNotFound(variantId, `Variant not found: ${variantId}`);
    }
    const productImages = await loadProductImages(this.productsService, [variant]);
    return this.toVariantSummaryDto(variant, productImages.get(variant.productId));
  }

  /**
   * One picture of a variant's resolved list (its own, else the product's).
   * Declared next to `variants/:variantId` and BEFORE `:productId/images/:index`:
   * `variants/<id>/images/<n>` has the same shape as that route with
   * productId = 'variants', so order decides which handler gets it.
   */
  @AnyRole()
  @Get('variants/:variantId/images/:index')
  @ApiOperation({
    summary: "Get one of a variant's images",
    description:
      "Streams the picture at `index` of the variant's resolved list (its own images, or " +
      "the product's when it has none) from the shop, through OpenLinker. Only an index is " +
      'accepted, never a url.',
  })
  @ApiParam({ name: 'variantId', description: 'Internal variant ID (e.g. ol_variant_...)' })
  @ApiParam({ name: 'index', description: 'Zero-based index into the resolved image list' })
  @ApiResponse({ status: 200, description: 'The image bytes' })
  @ApiResponse({ status: 404, description: 'No such variant, image, or the shop did not answer' })
  @ApiResponse({ status: 503, description: 'Not fetched from the shop yet; ask again later' })
  async getVariantImage(
    @Param('variantId') variantId: string,
    @Param('index') index: string,
    @Res() response: Response
  ): Promise<void> {
    const parsed = Number(index);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw productVariantImageNotFound(variantId, index);
    }

    const result = await this.productImages.getVariantImage(variantId, parsed);
    if (result.kind === 'failure') {
      if (result.reason === 'not-ready') refuseNotReady(response, index);
      throw productVariantImageNotFound(variantId, index);
    }

    sendImage(response, result.image);
  }

  @AnyRole()
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get product detail',
    description: 'Returns a single product with its variants and external identifier mappings.',
  })
  @ApiParam({ name: 'id', description: 'Internal product ID (e.g. ol_product_...)' })
  @ApiResponse({ status: 200, description: 'Product detail', type: ProductResponseDto })
  @ApiResponse({ status: 404, description: 'Product not found' })
  async getProduct(@Param('id') id: string): Promise<ProductResponseDto> {
    const product = await this.productsService.getProduct(id);
    if (!product) {
      throw productNotFound(id);
    }

    // Load variants
    const { items: variants, total: variantCount } = await this.productsService.listVariants(
      { productId: id },
      { limit: MAX_VARIANTS_IN_DETAIL, offset: 0 }
    );

    if (variantCount > MAX_VARIANTS_IN_DETAIL) {
      this.logger.warn(
        `Product ${id} has ${variantCount} variants but detail response is capped at ${MAX_VARIANTS_IN_DETAIL}`
      );
    }

    // Load external IDs for product and all variants in parallel
    const [productExternalIds, ...variantExternalIdResults] = await Promise.all([
      this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, id),
      ...variants.map((v) => this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, v.id)),
    ]);

    // The default-images rule needs EVERY sibling (an image is a sibling's when
    // that sibling names it), so a capped page is completed before resolving.
    const siblings =
      variantCount > variants.length
        ? await this.productsService.getVariantsByProductId(id)
        : variants;

    const variantDtos = variants.map((v, i) => {
      const dto = this.toVariantDto(v, product.images);
      dto.externalIds = variantExternalIdResults[i].map((e) => this.toExternalIdDto(e));
      // Resolved here so the browser shows the list the offer builder will
      // publish without holding a copy of the rule (#591: no core import).
      dto.defaultImages = resolveVariantDefaultImages(v, siblings, product.images);
      return dto;
    });

    const dto = this.toProductDto(product);
    dto.variants = variantDtos;
    dto.externalIds = productExternalIds.map((e) => this.toExternalIdDto(e));
    return dto;
  }

  /**
   * One of the product's own pictures, fetched by OpenLinker and handed on.
   *
   * `@AnyRole()` matches `GET /products/:id` above — a product's photo is no
   * more sensitive than the product — and that audience deliberately includes
   * `packer`, who has no other permission at all and needs to see what the
   * thing in their hand should look like.
   *
   * The service explains why this exists rather than a plain stored url, and
   * why `index` and never a caller-supplied url. A picture that is not fetched
   * yet answers 503, which the web app asks for again. Every other failure
   * answers 404: the distinctions between them (shop down, wrong content type,
   * bad url) are operator diagnostics, in the log, not something a browser
   * painting an `<img>` can act on differently.
   */
  @AnyRole()
  @Get(':productId/images/:index')
  @ApiOperation({
    summary: "Get one of a product's images",
    description:
      "Streams the product's image at `index` from the shop, through OpenLinker. " +
      'The image url itself is never accepted from the caller — only an index into ' +
      "the product's own stored images (#3340 follow-up).",
  })
  @ApiParam({ name: 'productId', description: 'Internal product ID (e.g. ol_product_...)' })
  @ApiParam({ name: 'index', description: 'Zero-based index into the product images array' })
  @ApiResponse({ status: 200, description: 'The image bytes' })
  @ApiResponse({ status: 404, description: 'No such product, image, or the shop did not answer' })
  @ApiResponse({ status: 503, description: 'Not fetched from the shop yet; ask again later' })
  async getProductImage(
    @Param('productId') productId: string,
    @Param('index') index: string,
    @Res() response: Response
  ): Promise<void> {
    const parsed = Number(index);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw productImageNotFound(productId, index);
    }

    const result = await this.productImages.getImage(productId, parsed);
    if (result.kind === 'failure') {
      if (result.reason === 'not-ready') refuseNotReady(response, index);
      throw productImageNotFound(productId, index);
    }

    sendImage(response, result.image);
  }

  @AnyRole()
  @Get(':productId/variants')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List variants for a product',
    description:
      'Returns a paginated list of variants belonging to a specific product. ' +
      'Set `?withTotal=false` to get the page WITHOUT its total: the `total` field is omitted entirely (never `0`) and the count this list cannot serve from an index is skipped. Fetch the number separately from `GET /products/:productId/variants/count` (#2944).',
  })
  @ApiParam({ name: 'productId', description: 'Internal product ID (e.g. ol_product_...)' })
  @ApiResponse({
    status: 200,
    description: 'Paginated variant list',
    type: PaginatedProductVariantsResponseDto,
  })
  async listVariantsByProduct(
    @Param('productId') productId: string,
    @Query() query: ListProductVariantsQueryDto
  ): Promise<PaginatedProductVariantsResponseDto> {
    const { withTotal, limit = 20, offset = 0 } = query;

    // `?withTotal=false` omits `total` rather than reporting 0 (#2944); the
    // second stage is `GET /products/:productId/variants/count`.
    if (withTotal === false) {
      const rows = await this.productsService.listVariantRows(
        toProductVariantFilters(query, productId),
        { limit, offset }
      );
      const rowImages = await loadProductImages(this.productsService, rows);
      return {
        items: rows.map((v) => this.toVariantDto(v, rowImages.get(v.productId))),
        limit,
        offset,
      };
    }

    const { items, total } = await this.productsService.listVariants(
      toProductVariantFilters(query, productId),
      { limit, offset }
    );
    const itemImages = await loadProductImages(this.productsService, items);

    return {
      items: items.map((v) => this.toVariantDto(v, itemImages.get(v.productId))),
      total,
      limit,
      offset,
    };
  }

  @AnyRole()
  @Get(':productId/variants/count')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'productId', description: 'Internal product ID (e.g. ol_product_...)' })
  @ApiOperation({
    summary: 'Count variants for a product',
    description:
      'The total for the same filters `GET /products/:productId/variants` accepts, without a ' +
      'page (#2944).',
  })
  @ApiResponse({ status: 200, description: 'Row count', type: PaginatedTotalResponseDto })
  async countVariantsByProduct(
    @Param('productId') productId: string,
    @Query() query: CountProductVariantsQueryDto
  ): Promise<PaginatedTotalResponseDto> {
    const total = await this.productsService.countVariants(
      toProductVariantFilters(query, productId)
    );
    return { total };
  }

  /**
   * The tax-rate provenance journal for one catalogue item (#2250, ADR-063 § 4).
   *
   * The journal's whole point is that "the shop changed it", "we wrote this to
   * the offer" and "somebody overwrote it afterwards" are separable facts, and
   * a stored value alone cannot separate them - so this is the read an operator
   * uses to attribute a shop-versus-channel disagreement instead of guessing.
   *
   * Scoped exactly the way the journal stores its rows: no `variantId` reads the
   * PRODUCT-level entries, and a `variantId` reads that variant's. The two are
   * deliberately not merged here - a variant with no override of its own has no
   * entries, and folding the product's in would present them as the variant's.
   */
  @AnyRole()
  @Get(':productId/tax-rate-journal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Tax-rate provenance journal for a product or variant',
    description:
      "Returns the latest journal entry per connection for one catalogue item: what the shop said, what OpenLinker wrote onto a channel, and what a channel reported back. Omit `variantId` for the product-level entries; pass one for that variant's.",
  })
  @ApiParam({ name: 'productId', description: 'Internal product ID (e.g. ol_product_...)' })
  @ApiQuery({
    name: 'variantId',
    required: false,
    description:
      'Internal variant ID (e.g. ol_variant_...). Omitted reads the product-level entries.',
  })
  @ApiResponse({
    status: 200,
    description: 'Latest tax-rate journal entry per connection',
    type: TaxRateJournalResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Product not found' })
  async getTaxRateJournal(
    @Param('productId') productId: string,
    @Query('variantId') variantId?: string
  ): Promise<TaxRateJournalResponseDto> {
    // A 404 for an unknown product rather than an empty list: an empty journal
    // is a real answer ("nothing has been observed yet") and must not be
    // indistinguishable from a mistyped id.
    const product = await this.productsService.getProduct(productId);
    if (!product) {
      throw productNotFound(productId);
    }

    const entries = await this.taxRateJournal.getLatestPerConnection(productId, variantId ?? null);
    return { items: entries.map((entry) => toTaxRateJournalEntryDto(entry)) };
  }

  private toProductDto(product: Product): ProductResponseDto {
    // Timestamps are optional on the Product interface because adapters produce
    // pre-persistence products. In this controller the product is always
    // repository-sourced (see ProductRepository#toDomain), so timestamps are
    // guaranteed present — non-null assertion crashes loudly if the invariant
    // ever breaks, which is preferable to silently emitting a 1970 epoch date.
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      price: product.price,
      currency: product.currency ?? null,
      description: product.description,
      images: product.images,
      categories: product.categories ?? null,
      ...(product.features ? { features: product.features } : {}),
      ...(product.categoryBreadcrumb ? { categoryBreadcrumb: product.categoryBreadcrumb } : {}),
      // #2255 — `undefined` and `null` are collapsed to `null` here on purpose:
      // the wire has one absence, and the STATE lives in `taxRateReadAt`.
      taxRate: product.taxRate ?? null,
      taxRateCountry: product.taxRateCountry ?? null,
      taxRateReadAt: product.taxRateReadAt?.toISOString() ?? null,
      taxRateUnknownReason: product.taxRateUnknownReason ?? null,
      createdAt: product.createdAt!.toISOString(),
      updatedAt: product.updatedAt!.toISOString(),
    };
  }

  private toVariantDto(
    variant: ProductVariant,
    productImages: readonly string[] | null | undefined
  ): ProductVariantResponseDto {
    return variantToDto(variant, productImages);
  }

  /**
   * Lightweight projection used by `GET /products/variants/:variantId` (#464).
   * Builds a human label from the variant's attribute map when present
   * (e.g. `{ color: 'Red', size: '42' }` → `"Red / 42"`); falls back to
   * undefined so the FE can render the SKU as the primary label. Sorts by
   * attribute key so the label is deterministic regardless of how the
   * variant came off the wire (JSONB column reads, future projections,
   * etc.) — `Object.values` would otherwise rely on insertion order.
   */
  private toVariantSummaryDto(
    variant: ProductVariant,
    productImages: readonly string[] | null | undefined
  ): ProductVariantSummaryResponseDto {
    const attributeValues = Object.entries(variant.attributes ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => (typeof v === 'string' ? v.trim() : ''))
      .filter((v) => v.length > 0);
    return {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      ean: variant.ean ?? null,
      name: attributeValues.length > 0 ? attributeValues.join(' / ') : undefined,
      ...variantImageProxyPaths(variant, productImages),
      isStale: variant.isStale ?? false,
      staleAt: variant.staleAt?.toISOString() ?? null,
    };
  }

  private toExternalIdDto(mapping: {
    externalId: string;
    platformType: string;
    connectionId: string;
  }): ExternalIdMappingDto {
    return {
      externalId: mapping.externalId,
      platformType: mapping.platformType,
      connectionId: mapping.connectionId,
    };
  }
}

/**
 * Variants Controller
 *
 * Separate controller for variant-level routes that don't live under /products.
 *
 * @module apps/api/src/products/http
 */
@ApiBearerAuth()
@ApiTags('variants')
@Controller('variants')
export class VariantsController {
  constructor(
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService
  ) {}

  @AnyRole()
  @Get('search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Search variants',
    description:
      'Search variants across all products by SKU, EAN, or GTIN. ' +
      'Set `?withTotal=false` to get the page WITHOUT its total: the `total` field is omitted entirely (never `0`) and the count this list cannot serve from an index is skipped. Fetch the number separately from `GET /variants/search/count` (#2944).',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated variant search results',
    type: PaginatedProductVariantsResponseDto,
  })
  async searchVariants(
    @Query() query: ListProductVariantsQueryDto
  ): Promise<PaginatedProductVariantsResponseDto> {
    const { withTotal, limit = 20, offset = 0 } = query;

    // `?withTotal=false` omits `total` rather than reporting 0 (#2944); the
    // second stage is `GET /variants/search/count`. This is the variant read
    // with the non-sargable predicate - the SKU / EAN / GTIN `ILIKE` - so it
    // is the one where the split earns its keep.
    if (withTotal === false) {
      const rows = await this.productsService.listVariantRows(toProductVariantFilters(query), {
        limit,
        offset,
      });
      const rowImages = await loadProductImages(this.productsService, rows);
      return {
        items: rows.map((v) => this.toVariantDto(v, rowImages.get(v.productId))),
        limit,
        offset,
      };
    }

    const { items, total } = await this.productsService.listVariants(
      toProductVariantFilters(query),
      { limit, offset }
    );
    const itemImages = await loadProductImages(this.productsService, items);

    return {
      items: items.map((v) => this.toVariantDto(v, itemImages.get(v.productId))),
      total,
      limit,
      offset,
    };
  }

  @AnyRole()
  @Get('search/count')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Count variants matching a search',
    description:
      'The total for the same filters `GET /variants/search` accepts, without a page (#2944).',
  })
  @ApiResponse({ status: 200, description: 'Row count', type: PaginatedTotalResponseDto })
  async countSearchVariants(
    @Query() query: CountProductVariantsQueryDto
  ): Promise<PaginatedTotalResponseDto> {
    const total = await this.productsService.countVariants(toProductVariantFilters(query));
    return { total };
  }

  private toVariantDto(
    variant: ProductVariant,
    productImages: readonly string[] | null | undefined
  ): ProductVariantResponseDto {
    return variantToDto(variant, productImages);
  }
}

/** Runs `read` over `ids` in `MAX_STOCK_VIEW_VARIANT_IDS`-sized chunks, sequentially. */
export async function chunkedRead<T>(
  ids: readonly string[],
  read: (chunk: string[]) => Promise<readonly T[]>
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += MAX_STOCK_VIEW_VARIANT_IDS) {
    out.push(...(await read(ids.slice(i, i + MAX_STOCK_VIEW_VARIANT_IDS))));
  }
  return out;
}
