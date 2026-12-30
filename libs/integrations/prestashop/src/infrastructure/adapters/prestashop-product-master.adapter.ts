/**
 * PrestaShop Product Master Adapter
 *
 * Implements ProductMasterPort for PrestaShop WebService API. Provides read-only
 * access to PrestaShop product catalog. Write operations throw NotSupportedException.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 * @implements {ProductMasterPort}
 */
import type {
  ProductMasterPort,
  Product,
  ProductVariant,
  ProductFilters,
  ProductCreate,
  ProductUpdate,
  ProductVariantCreate,
  Category,
} from '@openlinker/core/products';
import { normalizeBarcode, normalizeToEan13, MasterProductNotFoundError } from '@openlinker/core/products';
import type { IdentifierMappingPort, Connection } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import type { IPrestashopWebserviceClient } from '../http/prestashop-webservice.client.interface';
import type {
  IPrestashopProductMapper,
  PrestashopProduct,
  PrestashopCombination,
} from '../mappers/prestashop.mapper.interface';
import type { PrestashopConnectionConfig } from '@openlinker/integrations-prestashop';
import type { PrestashopPriceField, PrestashopSort } from '../http/prestashop-query.builder';
import {
  PrestashopApiException,
  PrestashopNotSupportedException,
  PrestashopResourceNotFoundException,
} from '@openlinker/integrations-prestashop';
import { Logger } from '@openlinker/shared/logging';
import type { PrestashopAttributeResolver } from '../provisioners/prestashop-attribute.resolver';
import type { PrestashopFeatureResolver } from '../provisioners/prestashop-feature.resolver';
import type { PrestashopCategoryPathResolver } from '../provisioners/prestashop-category-path.resolver';
import type { OptionValueResolver } from '../../domain/types/prestashop-product-option.types';
import type { PrestashopTaxRateResolver } from '../provisioners/prestashop-tax-rate.resolver';
import type { PrestashopShopUnitsResolver } from '../provisioners/prestashop-shop-units.resolver';
import type { PrestashopSalesCountryResolver } from '../provisioners/prestashop-sales-country.resolver';
import type { PrestashopSalesCountry } from '../provisioners/prestashop-sales-country.types';
import { buildPrestashopPhysicalData, type PrestashopShopUnits } from '../mappers/prestashop-physical-data';
import {
  PRESTASHOP_UNNARROWED_MAX_ROWS,
  readAllPrestashopResourcePages,
} from '../http/prestashop-paged-read';
import { PrestashopOrFilterIgnoredException } from '../../domain/exceptions/prestashop-or-filter-ignored.exception';
import { PrestashopPackUnreadableException } from '../../domain/exceptions/prestashop-pack-unreadable.exception';
import { readPackDefinition } from '../../domain/types/prestashop-pack.types';
import type {
  BulkProductReader,
  BundleReader,
  ExternalBundleComposition,
  ProductTaxRateReader,
  ProductCreator,
  ReadProductTaxRateInput,
  TaxRateResolution,
} from '@openlinker/core/products';

/**
 * The virtual field PrestaShop fills with its own gross price for the sales
 * country (ADR-077). See `PrestashopPriceField`.
 */
const GROSS_PRICE_FIELD = 'ol_gross';

/**
 * Largest difference, in currency units, between PrestaShop's own gross price
 * and `net x (1 + rate)` that still counts as "the shop charges this rate".
 * One cent absorbs PrestaShop rounding a 6-decimal net; anything wider means
 * the shop computed a different rate than the one OpenLinker resolved.
 */
const GROSS_PRICE_TOLERANCE = 0.01;

/**
 * PrestaShop Product Master Adapter
 *
 * Read-only adapter for PrestaShop product catalog operations.
 *
 * Catalogue prices are reported GROSS (ADR-077): PrestaShop's own computed
 * price for the connection's sales country, accepted only when it agrees with
 * the tax rate the shop's rules name for that country. Anything else reports
 * no price rather than the tax-excluded `price` field, which every consumer
 * would read as gross.
 */
export class PrestashopProductMasterAdapter
  implements ProductMasterPort, ProductTaxRateReader, BulkProductReader, BundleReader, ProductCreator
{
  private readonly logger = new Logger(PrestashopProductMasterAdapter.name);

  /**
   * One `GET /api/products/{id}` per product per adapter instance (#2592).
   *
   * The catalogue sweep read the same product resource three times per SKU:
   * `getProduct` and `getProductVariants` each fetched it, and
   * `readProductTaxRate` made the tax resolver fetch it a third time through
   * its own code path. Measured at exactly 3.00 fetches for 100 of 100
   * products, twice.
   *
   * An adapter instance lives for one capability resolution, i.e. one child
   * job, which is the right scope: within a job those reads want the same
   * snapshot, and the next job builds a new adapter and re-reads. A
   * longer-lived cache would serve a stale product to a later sync.
   *
   * Keyed by the PrestaShop id, since one instance can be asked about several
   * products through `getProducts`.
   */
  private readonly productResourceCache = new Map<string, Promise<PrestashopProduct>>();

  /**
   * Combinations per PrestaShop product id, when {@link prefetchProducts} read
   * them in bulk (#2593).
   *
   * Separate from {@link productResourceCache} because it is populated only by
   * the bulk path: `getProductVariants` on its own has one product to ask about
   * and gains nothing from a memo. An ABSENT key means "not prefetched" and
   * falls through to the per-product read, so a product the bulk read did not
   * cover behaves exactly as before - which is why an empty array must be
   * stored for a product that genuinely has no combinations, rather than left
   * out.
   */
  private readonly combinationsCache = new Map<string, PrestashopCombination[]>();

  /** The connection's sales country, resolved once per adapter instance (ADR-077). */
  private salesCountry: Promise<PrestashopSalesCountry | null> | undefined;

  /** Products whose missing gross price was already logged by this instance. */
  private readonly grossUnavailableLogged = new Set<string>();

  constructor(
    private readonly httpClient: IPrestashopWebserviceClient,
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly productMapper: IPrestashopProductMapper,
    private readonly connection: Connection,
    // Optional so existing constructions (tests) stay valid; the factory always
    // supplies a process-singleton instance so its option-value cache persists
    // across per-product adapter instances (#1050).
    private readonly attributeResolver?: PrestashopAttributeResolver,
    // Optional, process-singleton (mirrors attributeResolver). Resolves product
    // features → `{name,value}[]` (#1096 F2). A resolver failure never breaks
    // product sync — the product simply carries no features.
    private readonly featureResolver?: PrestashopFeatureResolver,
    // Optional, process-singleton. Resolves the product's full category PATH
    // (root→leaf, {id,name}) (#1096 F3). A resolver failure never breaks product
    // sync — `categoryBreadcrumb` is left unset and the bare-id `categories`
    // fallback applies.
    private readonly categoryPathResolver?: PrestashopCategoryPathResolver,
    // Optional, process-singleton (mirrors the resolvers above). Present makes
    // this adapter a `ProductTaxRateReader` in practice; absent, the guard
    // still narrows (the method exists) but every read reports `unreadable`,
    // which is the honest answer for a shop whose resolver was never wired.
    private readonly taxRateResolver?: PrestashopTaxRateResolver,
    // Optional, process-singleton. Reads the shop's weight/dimension units once
    // per connection so variants can carry grams / millimetres (#3650). Absent,
    // variants simply carry no physical data.
    private readonly shopUnitsResolver?: PrestashopShopUnitsResolver,
    // Optional, process-singleton. Names the country gross catalogue prices are
    // read for (ADR-077). Absent, no gross price can be read and every product
    // reports none - never the tax-excluded field in its place.
    private readonly salesCountryResolver?: PrestashopSalesCountryResolver
  ) {}

  /**
   * Read a PrestaShop pack's components (#3932). `null` for an ordinary product.
   *
   * Variant ids are expressed the way `getProductVariants` writes its mappings:
   * the combination id, or `product:{id}` for the synthetic variant of a product
   * with no combinations, so core resolves them through identifier mapping
   * without knowing either convention.
   */
  async readBundleComposition(
    externalProductId: string
  ): Promise<ExternalBundleComposition | null> {
    const pack = readPackDefinition(await this.fetchProductResource(externalProductId));
    if (pack === null) {
      return null;
    }
    if (pack.unreadableComponentCount > 0) {
      throw new PrestashopPackUnreadableException(externalProductId, pack.unreadableComponentCount);
    }
    return {
      components: pack.components.map((component) => ({
        externalProductId: component.productId,
        externalVariantId: component.combinationId ?? `product:${component.productId}`,
        quantity: component.quantity,
      })),
    };
  }

  /**
   * `GET /api/products/{id}`, served from {@link productResourceCache} when
   * this instance has already asked for it.
   *
   * The PROMISE is cached rather than its value, so two concurrent callers
   * within one job share a single request instead of racing to issue two.
   * A rejection is evicted, so a transient failure does not pin an error for
   * the rest of the job. A synchronous throw out of `getResource` never reaches
   * the `set` below, so nothing poisoned enters the cache on that path either.
   */
  private async fetchProductResource(externalId: string): Promise<PrestashopProduct> {
    const cached = this.productResourceCache.get(externalId);
    if (cached !== undefined) {
      return cached;
    }
    const pending = (async (): Promise<PrestashopProduct> => {
      // The gross price rides on the same read (ADR-077), so it costs nothing
      // extra. `product_attribute=0` prices the bare product: without it
      // PrestaShop folds in the DEFAULT combination's impact.
      const country = await this.resolveSalesCountry();
      return country
        ? this.httpClient.getResource<PrestashopProduct>('products', externalId, {
            priceFields: this.grossPriceFields(country, 0),
          })
        : this.httpClient.getResource<PrestashopProduct>('products', externalId);
    })().catch((error: unknown) => {
      this.productResourceCache.delete(externalId);
      throw error;
    });
    this.productResourceCache.set(externalId, pending);
    return pending;
  }

  /**
   * The connection's sales country (ADR-077), resolved at most once per
   * adapter instance. `null` when no resolver is wired or the shop cannot name
   * one; a failed read rejects and is not memoised, so a retry asks again.
   */
  private resolveSalesCountry(): Promise<PrestashopSalesCountry | null> {
    if (!this.salesCountryResolver) {
      return Promise.resolve(null);
    }
    if (this.salesCountry === undefined) {
      const configured = (this.connection.config as Record<string, unknown> | null | undefined)?.[
        'salesCountryIso2'
      ];
      this.salesCountry = this.salesCountryResolver
        .resolve(
          this.connection.id,
          typeof configured === 'string' && configured.trim().length > 0 ? configured : undefined,
          this.httpClient
        )
        .catch((error: unknown) => {
          this.salesCountry = undefined;
          throw error;
        });
    }
    return this.salesCountry;
  }

  private grossPriceFields(
    country: PrestashopSalesCountry,
    productAttribute?: number
  ): PrestashopPriceField[] {
    return [
      {
        name: GROSS_PRICE_FIELD,
        countryId: country.countryId,
        useTax: true,
        ...(productAttribute !== undefined ? { productAttribute } : {}),
      },
    ];
  }

  /**
   * The gross catalogue price for one product or combination (ADR-077), or
   * `undefined` when OpenLinker cannot vouch for one.
   *
   * PrestaShop's own computed price is taken only when the shop's tax rules
   * name a rate for the sales country AND that price equals `net x (1 + rate)`
   * within a cent. The second check is what catches the cases PrestaShop
   * prices without the tax OpenLinker resolved: a country with no rule of its
   * own (a US-default shop with a Polish group), a state-only rule, an inactive
   * group, ecotax. In every one of them reporting PrestaShop's figure would
   * publish a net-looking price as gross - the defect ADR-077 exists to end.
   *
   * A shop with taxes switched off (`PS_TAX = 0`) charges the net price to
   * everyone, so its figure is taken as it stands.
   *
   * @throws PrestashopApiException when a tax read failed - the sync retries
   *   rather than recording a missing price over a transient error
   */
  private async toGrossCataloguePrice(input: {
    externalProductId: string;
    product: PrestashopProduct;
    netPrice: number | undefined;
    row: Record<string, unknown>;
    subject: string;
  }): Promise<number | undefined> {
    const country = await this.resolveSalesCountry();
    if (!country) {
      return this.grossUnavailable(input.externalProductId, 'the connection has no sales country');
    }
    const gross = this.readNumericField(input.row[GROSS_PRICE_FIELD]);
    if (gross === undefined) {
      return this.grossUnavailable(
        input.externalProductId,
        `PrestaShop returned no computed price for ${input.subject}`
      );
    }
    if (!country.taxesEnabled) {
      return this.roundMoney(gross);
    }
    if (!this.taxRateResolver) {
      return this.grossUnavailable(input.externalProductId, 'no tax-rate resolver is wired');
    }
    const resolution = await this.taxRateResolver.resolveProductTaxRate(
      input.externalProductId,
      undefined,
      this.connection.id,
      this.httpClient,
      input.product,
      { countryId: country.countryId }
    );
    if (resolution.kind === 'unknown') {
      if (resolution.reason === 'transport') {
        throw new PrestashopApiException(
          `Could not read the tax rate for product ${input.externalProductId}: ${resolution.evidence}`,
          resolution.statusCode
        );
      }
      return this.grossUnavailable(
        input.externalProductId,
        `no tax rate for ${country.iso2}: ${resolution.evidence}`
      );
    }
    if (input.netPrice === undefined) {
      return this.grossUnavailable(
        input.externalProductId,
        `${input.subject} has no tax-excluded price to check against`
      );
    }
    const shopGross = this.roundMoney(gross);
    const expected = this.roundMoney(input.netPrice * (1 + resolution.rate));
    // Compared in whole cents: `24.60 - 24.59` is 0.010000000000001563 in
    // floating point, which a `> 0.01` test would reject.
    const gapCents = Math.abs(Math.round(shopGross * 100) - Math.round(expected * 100));
    if (gapCents > Math.round(GROSS_PRICE_TOLERANCE * 100)) {
      return this.grossUnavailable(
        input.externalProductId,
        `PrestaShop charges ${shopGross} for ${input.subject} in ${country.iso2} ` +
          `(${country.source === 'setting' ? 'sales country setting' : 'shop default country'}), ` +
          `but ${input.netPrice} at the resolved ${this.formatPercent(resolution.rate)}% ` +
          `(${resolution.matchedBy} rule) would be ${expected}`
      );
    }
    return shopGross;
  }

  /** Log once per product per instance, then report "no price". */
  private grossUnavailable(externalProductId: string, reason: string): undefined {
    if (!this.grossUnavailableLogged.has(externalProductId)) {
      this.grossUnavailableLogged.add(externalProductId);
      this.logger.warn(
        `prestashop_gross_price_unavailable - product ${externalProductId} ` +
          `(connection: ${this.connection.id}) reports no catalogue price: ${reason}. ` +
          `Set the sales country on the connection, or fix the product's tax rules in the shop.`
      );
    }
    return undefined;
  }

  private readNumericField(value: unknown): number | undefined {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
  }

  /** Half-up to the cent; rounding a catalogue price is this adapter's job (ADR-063 § 5). */
  private roundMoney(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private formatPercent(fraction: number): string {
    return String(Math.round(fraction * 1_000_000) / 10_000);
  }

  /**
   * PrestaShop keys tax on the **product**, through
   * `id_tax_rules_group -> tax_rules -> taxes`. A combination carries no tax of
   * its own, so `variantId` is ignored and every variant of a product shares
   * the product's rate (#2054).
   */
  readsTaxRatePerVariant(): boolean {
    return false;
  }

  /**
   * State the product's tax rate (#2054, ADR-063).
   *
   * Delegates to the existing `PrestashopTaxRateResolver` rather than
   * re-walking the three-hop chain: that resolver already draws the
   * `id_tax_rules_group = 0` ("No tax", a deliberate operator statement) versus
   * *unreadable* line the core contract needs, and duplicating it would give
   * the two paths two chances to disagree about the same shop.
   *
   * Two translations happen here and nowhere else.
   *
   * **A `transport` unknown is re-raised, not reported as unknown.** The core
   * contract reserves `kind: 'unknown'` for "the master answered and named no
   * rate" - a condition an operator fixes in the shop. A failed call says
   * nothing about the configuration, and recording it would freeze a false
   * `no rate` onto the catalogue row until the next sync.
   *
   * **The rate is converted from a fraction to a percent code.** The resolver
   * speaks fractions (`0.23`); the neutral contract is percent-as-string
   * (`'23'`, #2247). Rounding to four decimal places before scaling keeps
   * `0.23 * 100` from surfacing as `23.000000000000004`.
   *
   * The connection's sales country (ADR-077) is passed, so the projected rate
   * and the gross catalogue price describe the same country and the same
   * resolver call serves both. The country is reported as `countryIso2` only
   * when a rule for exactly that country matched: a channel that keys tax on
   * the country (Allegro's `taxRateCountry`) must never be told a rate belongs
   * to a country - a US-default shop, say - that the shop has no rule for.
   * Without a sales country the resolver falls through to the catch-all rule,
   * as before (ADR-063 § 7).
   */
  async readProductTaxRate(input: ReadProductTaxRateInput): Promise<TaxRateResolution> {
    if (!this.taxRateResolver) {
      return { kind: 'unknown', reason: 'unreadable', detail: 'tax-rate resolver not configured' };
    }

    const externalIds = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Product,
      input.productId
    );
    const externalId = externalIds.find((m) => m.connectionId === this.connection.id)?.externalId;
    if (!externalId) {
      throw new MasterProductNotFoundError(input.productId, this.connection.id);
    }

    // Hand the resolver the product this instance has already fetched (#2592):
    // all it reads is `id_tax_rules_group`, and re-fetching cost one extra
    // `GET /api/products/{id}` per SKU on every catalogue sweep. A failure here
    // is not fatal to the rate read - the resolver falls back to fetching it
    // itself, which is exactly the pre-#2592 path. That fallback is not free:
    // the shop is asked for the same product twice, once here and once in the
    // resolver. Paying it keeps the resolver's own `transportUnknown` evidence,
    // which is what the re-raise below reports, so a swallowed failure here
    // never turns into a silent "no rate" on the catalogue row.
    const preloaded = await this.fetchProductResource(externalId).catch(() => undefined);
    const country = await this.resolveSalesCountry();

    const resolution = country
      ? await this.taxRateResolver.resolveProductTaxRate(
          externalId,
          undefined,
          this.connection.id,
          this.httpClient,
          preloaded,
          { countryId: country.countryId }
        )
      : await this.taxRateResolver.resolveProductTaxRate(
          externalId,
          undefined,
          this.connection.id,
          this.httpClient,
          preloaded
        );

    if (resolution.kind === 'resolved') {
      return {
        kind: 'resolved',
        code: formatRateAsPercentCode(resolution.rate),
        countryIso2: country && resolution.matchedBy === 'country' ? country.iso2 : null,
      };
    }

    if (resolution.reason === 'transport') {
      throw new PrestashopApiException(
        `Could not read the tax rate for product ${externalId}: ${resolution.evidence}`,
        resolution.statusCode
      );
    }

    // The resolver's own reasons map straight onto the neutral vocabulary: an
    // `ambiguous` group (several candidate rules, no unambiguous pick) is the
    // same answer the WooCommerce master gives for the same shape, and must not
    // collapse into `not-configured` - the shop is not misconfigured, it just
    // cannot be reduced to one rate without a country to ask for.
    if (resolution.reason === 'ambiguous') {
      return { kind: 'unknown', reason: 'ambiguous', detail: resolution.evidence };
    }

    return { kind: 'unknown', reason: 'not-configured', detail: resolution.evidence };
  }

  async getProduct(productId: string): Promise<Product> {
    this.logger.debug(`Getting product: ${productId} (connection: ${this.connection.id})`);

    try {
      // Resolve internal ID → external ID
      const externalIds = await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, productId);
      const prestashopId = externalIds.find(
        (e: { connectionId: string }) => e.connectionId === this.connection.id
      );

      if (!prestashopId) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
        const error = new PrestashopResourceNotFoundException(
          `Product not found: ${productId} (no external ID mapping for connection ${this.connection.id})`,
          CORE_ENTITY_TYPE.Product,
          productId,
          this.connection.id
        );
        throw error;
      }

      // Fetch from PrestaShop
      const prestashopProduct = await this.fetchProductResource(prestashopId.externalId);

      // Map to OpenLinker schema
      const langIdValue: number = this.resolveLangId();

      const mapped = this.productMapper.mapProduct(prestashopProduct, langIdValue);
      const price = await this.toGrossCataloguePrice({
        externalProductId: prestashopId.externalId,
        product: prestashopProduct,
        netPrice: this.parseProductPrice(prestashopProduct.price),
        row: prestashopProduct,
        subject: `product ${prestashopId.externalId}`,
      });

      // #1096 F2/F3 — enrich with shop-native features and a full category path so
      // a borrows destination (Erli) can emit `source:"shop"` taxonomy. Both are
      // best-effort: a resolver failure leaves the field empty/unset and never
      // breaks product sync.
      const features = await this.resolveFeatures(prestashopProduct, langIdValue);
      const categoryBreadcrumb = await this.resolveCategoryBreadcrumb(
        prestashopProduct,
        langIdValue
      );

      // Return with internal ID
      return {
        ...mapped,
        // Gross for the sales country, or null - never the tax-excluded field
        // the mapper read (ADR-077).
        price: price ?? null,
        id: productId,
        ...(features.length > 0 ? { features } : {}),
        ...(categoryBreadcrumb.length > 0 ? { categoryBreadcrumb } : {}),
      };
    } catch (error) {
      // Translate the platform not-found (missing mapping OR a 404 from the
      // webservice, i.e. deleted at the master) into the neutral core error so
      // core services can distinguish deletion from a transient failure (#1599).
      if (error instanceof PrestashopResourceNotFoundException) {
        throw new MasterProductNotFoundError(productId, this.connection.id, error);
      }
      throw error;
    }
  }

  /**
   * Resolve the product's features into neutral `{ name, value }[]` (#1096 F2).
   * Parses the raw refs in the mapper (I/O-free), then resolves ids → names via
   * the feature resolver. A resolver failure (or no resolver wired) yields `[]`
   * — features are best-effort enrichment, never a sync blocker (mirrors
   * `buildOptionValueResolver`).
   */
  private async resolveFeatures(
    prestashopProduct: PrestashopProduct,
    langId: number
  ): Promise<{ name: string; value: string }[]> {
    if (!this.featureResolver) {
      return [];
    }
    const refs = this.productMapper.extractFeatureRefs(prestashopProduct);
    if (refs.length === 0) {
      return [];
    }
    try {
      const lookups = await this.featureResolver.getFeatureLookups(
        this.connection.id,
        this.httpClient,
        (field, fieldLangId) => this.productMapper.localizeField(field, fieldLangId),
        langId
      );
      const features: { name: string; value: string }[] = [];
      for (const ref of refs) {
        const name = lookups.nameById.get(ref.featureId);
        const value = lookups.valueById.get(ref.featureValueId);
        if (name && value) {
          features.push({ name, value });
        }
      }
      return features;
    } catch (error) {
      this.logger.warn(
        `Failed to resolve PrestaShop product features (connection: ${this.connection.id}); ` +
          `omitting features: ${(error as Error).message}`
      );
      return [];
    }
  }

  /**
   * Resolve the product's full category path (root→leaf, `{ id, name }`) (#1096
   * F3) by walking the parent chain from `id_category_default`. Returns `[]` when
   * no resolver is wired, the product has no default leaf, or the walk fails — the
   * caller then falls back to the bare-id `categories` (mirrors
   * `buildOptionValueResolver`).
   */
  private async resolveCategoryBreadcrumb(
    prestashopProduct: PrestashopProduct,
    langId: number
  ): Promise<{ id: string; name: string }[]> {
    if (!this.categoryPathResolver) {
      return [];
    }
    const leafRaw = prestashopProduct.id_category_default;
    const leafId =
      leafRaw === null || leafRaw === undefined ? '' : String(leafRaw).trim();
    if (leafId.length === 0) {
      return [];
    }
    try {
      return await this.categoryPathResolver.resolvePath(
        this.connection.id,
        leafId,
        this.httpClient,
        (field, fieldLangId) => this.productMapper.localizeField(field, fieldLangId),
        langId
      );
    } catch (error) {
      this.logger.warn(
        `Failed to resolve PrestaShop category path (connection: ${this.connection.id}); ` +
          `falling back to bare category ids: ${(error as Error).message}`
      );
      return [];
    }
  }

  /**
   * Hydrate a page of products in a handful of requests instead of a handful
   * per product (#2593, `BulkProductReader`).
   *
   * Two bulk reads, both already implemented and both cheap because PrestaShop
   * answers `display=full` for a whole page: the products themselves through
   * the existing `getProducts` - which also batch-creates every identifier
   * mapping the page needs in one round trip - and the combinations of all of
   * them in one filtered collection read.
   *
   * Best-effort by contract. A failure logs and returns, leaving the caches
   * empty, so the per-product loop behind it reads exactly what it read before
   * this method existed. That is the only reason it is safe to put the whole
   * page's read behind one call: the fast path may vanish without the sync
   * losing a guarantee.
   */
  async prefetchProducts(externalIds: readonly string[]): Promise<void> {
    if (externalIds.length === 0) {
      return;
    }

    try {
      // The mapped result is discarded - the value is in the two caches it
      // seeds and the identifier mappings it creates. `limit` is the id count
      // because the WebService page size would otherwise cut the answer at 100
      // and leave the tail unwarmed, which reads as a slower sweep rather than
      // as an error.
      await this.getProducts({ externalIds: [...externalIds], limit: externalIds.length });
      await this.prefetchCombinations(externalIds);
    } catch (error) {
      this.logger.warn(
        `PrestaShop bulk product prefetch failed for ${String(externalIds.length)} product(s) ` +
          `(connection: ${this.connection.id}); falling back to per-product reads: ` +
          `${(error as Error).message}`
      );
    }
  }

  /**
   * One filtered `combinations` read for the whole page.
   *
   * A product with no combinations gets an explicit empty array, because an
   * absent key means "not prefetched" and would send `getProductVariants`
   * back to the shop for the simple products - the majority on an SMB
   * catalogue, and the ones this is cheapest for.
   *
   * The empty array is seeded only for ids the products read itself returned,
   * and only from a response proven to be ABOUT those ids. An empty array is a
   * positive claim that the product has no variants, and acting on a wrong one
   * stales every real variant and zeroes its offers (#1689). An absent key is
   * the honest answer for an id the shop did not confirm, and costs one
   * per-product read.
   *
   * Confirming the PRODUCT exists says nothing about whether the COMBINATIONS
   * filter was applied, so the response is checked in its own right: a row for
   * an id nobody asked for means the condition was dropped and the collection
   * came back whole - the #2616 shape, already observed on `stock_availables`
   * in #2598. Every such row would otherwise be discarded as unrequested and
   * every requested product left holding `[]`, i.e. a whole page of products
   * each claiming to have no variants. Refusing is the only safe reading; the
   * caller's catch then falls back to per-product reads.
   *
   * Nothing is seeded before the check, so a refusal leaves the cache untouched
   * rather than half-seeded.
   *
   * The completeness half of the sibling guard (`assertOrFilterHonoured`) is
   * deliberately NOT applied here: a product with no combinations is the
   * majority case on an SMB catalogue, so a missing id is the expected answer
   * rather than evidence of a dropped filter.
   */
  private async prefetchCombinations(externalIds: readonly string[]): Promise<void> {
    const country = await this.resolveSalesCountry();
    const combinations = await readAllPrestashopResourcePages<PrestashopCombination>(
      this.httpClient,
      'combinations',
      {
        custom: { id_product: externalIds.map(String) },
        ...(country ? { priceFields: this.grossPriceFields(country) } : {}),
      },
      {
        connectionId: this.connection.id,
        detail: `id_product in ${String(externalIds.length)} product(s)`,
        // A page of products can legitimately carry more combinations than a
        // single product ever would, so the narrowed budget is too tight here.
        maxRows: PRESTASHOP_UNNARROWED_MAX_ROWS,
      }
    );

    const requested = new Set(externalIds.map(String));
    for (const combination of combinations) {
      const answeredId = String(combination.id_product ?? '');
      if (!requested.has(answeredId)) {
        throw new PrestashopOrFilterIgnoredException(
          this.connection.id,
          'combinations',
          'id_product',
          [...requested],
          `it returned a combination of product ${answeredId === '' ? '(unreadable)' : answeredId}, ` +
            `which was not asked for`
        );
      }
    }

    for (const externalId of externalIds) {
      const key = String(externalId);
      if (this.productResourceCache.has(key)) {
        this.combinationsCache.set(key, []);
      }
    }
    for (const combination of combinations) {
      const productId = String(combination.id_product ?? '');
      const bucket = this.combinationsCache.get(productId);
      if (bucket !== undefined) {
        bucket.push(combination);
      }
    }
  }

  /**
   * Store each hydrated row against the id its per-product read would use.
   *
   * The promise, not the value, so the shape matches what
   * `fetchProductResource` stores and reads.
   */
  private seedProductResourceCache(products: readonly PrestashopProduct[]): void {
    for (const product of products) {
      const externalId = String(product.id ?? '');
      if (externalId.length > 0) {
        this.productResourceCache.set(externalId, Promise.resolve(product));
      }
    }
  }

  async getProducts(filters?: ProductFilters): Promise<Product[]> {
    this.logger.debug(`Getting products with filters (connection: ${this.connection.id})`);

    // Build PrestaShop filters. The gross price (ADR-077) rides on the same
    // read; `product_attribute=0` prices the bare product.
    const country = await this.resolveSalesCountry();
    const prestashopFilters = {
      ...this.buildPrestashopFilters(filters),
      ...(country ? { priceFields: this.grossPriceFields(country, 0) } : {}),
    };

    // Fetch from PrestaShop
    const prestashopProducts = await this.httpClient.listResources<PrestashopProduct>(
      'products',
      prestashopFilters,
      filters?.limit,
      filters?.offset
    );

    if (prestashopProducts.length === 0) {
      return [];
    }

    // Every row here is a fully hydrated product resource, i.e. exactly what
    // `fetchProductResource` would go and fetch one at a time. Seeding the memo
    // is what turns this read into a saving rather than an addition (#2593):
    // without it the sweep paid for the bulk read AND then re-read every product
    // through the per-product path.
    this.seedProductResourceCache(prestashopProducts);

    // Batch identifier mapping
    const mappingRequests = prestashopProducts.map((p) => ({
      entityType: 'Product' as const,
      externalId: String(p.id),
      connectionId: this.connection.id,
    }));

    const idMap = await this.identifierMapping.batchGetOrCreateInternalIds(mappingRequests);

    // Map products with internal IDs
    const langIdValue: number = this.resolveLangId();

    // Sequential, not `Promise.all`: each product may need a tax-rule read on a
    // cold cache, and a page fanned out at once would spend the connection's
    // rate limit in one burst. Products share a few tax groups, so most reads
    // after the first are served from the resolver's group cache.
    const products: Product[] = [];
    for (const prestashopProduct of prestashopProducts) {
      const externalId = String(prestashopProduct.id);
      const internalId =
        idMap.get(`${externalId}:${this.connection.id}`) || idMap.get(externalId) || '';

      if (!internalId) {
        this.logger.warn(`No internal ID mapped for external product: ${externalId}`);
        continue;
      }

      const mapped = this.productMapper.mapProduct(prestashopProduct, langIdValue);
      const price = await this.toGrossCataloguePrice({
        externalProductId: externalId,
        product: prestashopProduct,
        netPrice: this.parseProductPrice(prestashopProduct.price),
        row: prestashopProduct,
        subject: `product ${externalId}`,
      });
      products.push({
        ...mapped,
        price: price ?? null,
        id: internalId,
      });
    }
    return products;
  }

  async listExternalIds(filters?: { limit?: number; offset?: number }): Promise<string[]> {
    this.logger.debug(
      `Listing external product IDs (connection: ${this.connection.id}, limit: ${String(filters?.limit)}, offset: ${String(filters?.offset)})`
    );

    // Sorted, always (#2627 review). This is the one read `runBoundedSweep`
    // pages across TICKS - a 100k catalogue spans ~200 of them - so an unsorted
    // offset read has no tiling guarantee over a window of days: a product
    // inserted or deleted mid-cycle shifts the rows, and a live product sitting
    // at a page boundary is returned by no tick and never syncs for the whole
    // cycle. It is invisible to every guard the batched path added, because it
    // never enters a batch.
    const raw = await this.httpClient.listResources<{ id: string | number }>(
      'products',
      { display: '[id]', sort: ['id_ASC'] },
      filters?.limit,
      filters?.offset
    );

    return raw
      .map((r) => (r.id !== undefined && r.id !== null ? String(r.id) : ''))
      .filter((id) => id.length > 0);
  }

  async getProductVariants(productId: string): Promise<ProductVariant[]> {
    this.logger.debug(
      `Getting variants for product: ${productId} (connection: ${this.connection.id})`
    );

    // Resolve internal ID → external ID
    const externalIds = await this.identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Product, productId);
    const prestashopProductId = externalIds.find(
      (e: { connectionId: string }) => e.connectionId === this.connection.id
    );

    if (!prestashopProductId) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
      const error = new PrestashopResourceNotFoundException(
        `Product not found: ${productId} (no external ID mapping for connection ${this.connection.id})`,
        CORE_ENTITY_TYPE.Product,
        productId,
        this.connection.id
      );
      throw error;
    }

    // Fetch product for barcode fallback / synthetic variant
    const prestashopProduct = await this.fetchProductResource(prestashopProductId.externalId);

    // Fetch combinations from PrestaShop, unless the bulk prefetch already read
    // them for this page (#2593).
    // Paged: a product with more than a page of combinations reported only the
    // first page, and the missing variants read as not existing (#2608).
    const country = await this.resolveSalesCountry();
    const combinations =
      this.combinationsCache.get(prestashopProductId.externalId) ??
      (await readAllPrestashopResourcePages<PrestashopCombination>(
        this.httpClient,
        'combinations',
        {
          custom: { id_product: prestashopProductId.externalId },
          ...(country ? { priceFields: this.grossPriceFields(country) } : {}),
        },
        {
          connectionId: this.connection.id,
          detail: `id_product=${prestashopProductId.externalId}`,
        }
      ));

    if (combinations.length === 0) {
      const syntheticExternalId = `product:${prestashopProductId.externalId}`;
      const internalId = await this.identifierMapping.getOrCreateInternalId(
        CORE_ENTITY_TYPE.ProductVariant,
        syntheticExternalId,
        this.connection.id,
        {
          parentEntityType: CORE_ENTITY_TYPE.Product,
          parentInternalId: productId,
          metadata: {
            variantExternalId: syntheticExternalId,
            synthetic: true,
          },
        }
      );
      const sku = prestashopProduct.reference ?? `product-${prestashopProductId.externalId}`;
      const productEan = this.normalizeEan(prestashopProduct.ean13);
      const productGtin = this.normalizeGtin(prestashopProduct.upc);
      // Inherit the parent's gross price so the synthetic variant carries a
      // usable one (simple products are the common case for SMB shops). Absent
      // surfaces as a `no-master-price` blocker downstream (#792, ADR-077).
      const syntheticPrice = await this.toGrossCataloguePrice({
        externalProductId: prestashopProductId.externalId,
        product: prestashopProduct,
        netPrice: this.parseProductPrice(prestashopProduct.price),
        row: prestashopProduct,
        subject: `product ${prestashopProductId.externalId}`,
      });

      return [
        {
          id: internalId,
          productId,
          sku,
          attributes: null,
          ean: productEan ?? null,
          gtin: productGtin ?? null,
          ...(syntheticPrice !== undefined ? { price: syntheticPrice } : {}),
          ...(await this.resolvePhysicalData(prestashopProduct, undefined)),
        },
      ];
    }

    // Ensure stale synthetic variant mapping is removed once combinations exist
    const syntheticExternalId = `product:${prestashopProductId.externalId}`;
    await this.identifierMapping.deleteMapping(
      CORE_ENTITY_TYPE.ProductVariant,
      syntheticExternalId,
      this.connection.id
    );

    const mappingRequests = combinations.map((c) => ({
      entityType: 'ProductVariant' as const,
      externalId: String(c.id),
      connectionId: this.connection.id,
      context: {
        parentEntityType: CORE_ENTITY_TYPE.Product,
        parentInternalId: productId,
        metadata: {
          variantExternalId: String(c.id),
        },
      },
    }));

    const idMap = await this.identifierMapping.batchGetOrCreateInternalIds(mappingRequests);

    const productEan = this.normalizeEan(prestashopProduct.ean13);
    const productGtin = this.normalizeGtin(prestashopProduct.upc);

    // Resolve the option-value id → semantic-name map so variants carry
    // `{ Color: 'Red' }` instead of positional ids (#1050). A transient options
    // fetch must never break variant sync — on failure we fall back to the
    // positional shape via a null resolver. The ids these combinations name let
    // the resolver read the dictionary again when a value is new (#4622).
    const resolveOptionValue = await this.buildOptionValueResolver(
      combinations.flatMap((combination) => this.productMapper.extractOptionValueIds(combination))
    );

    // PrestaShop stores a combination's `price` as a price IMPACT (a delta on the
    // product base), not an absolute price — most sellers leave it 0/unset, which
    // previously surfaced `mapped.price = null/0` and a spurious `no-master-price`
    // blocker for every multi-variant product. Resolve the absolute master price
    // = base + impact (impact 0 when unset), mirroring the synthetic-variant
    // inheritance for simple products (#792 / #1096).
    const basePrice = this.parseProductPrice(prestashopProduct.price);

    const shopUnits = await this.resolveShopUnits();
    const physicalUnits = (impact: unknown): ReturnType<typeof buildPrestashopPhysicalData> =>
      buildPrestashopPhysicalData(prestashopProduct, impact, shopUnits);

    // Map variants with internal IDs. Sequential: each combination's gross
    // price goes through the same tax resolution, which the resolver caches per
    // product, so only the first one can cost a read.
    const variants: ProductVariant[] = [];
    for (const combination of combinations) {
      const externalId = String(combination.id);
      const internalId =
        idMap.get(`${externalId}:${this.connection.id}`) || idMap.get(externalId) || '';

      if (!internalId) {
        this.logger.warn(`No internal ID mapped for external variant: ${externalId}`);
        continue;
      }

      const mapped = this.productMapper.mapVariant(combination, productId, resolveOptionValue);
      if (combinations.length === 1) {
        if (!mapped.ean && productEan) {
          mapped.ean = productEan;
        }
        if (!mapped.gtin && productGtin) {
          mapped.gtin = productGtin;
        }
      }
      // `mapped.price` carries the parsed combination impact. Fold it onto the
      // base; fall back to the raw impact only when the product has no base.
      // This NET absolute price is what PrestaShop's own gross is checked
      // against below - it is never reported itself (ADR-077).
      const foldedNet =
        basePrice !== undefined
          ? Math.round((basePrice + (mapped.price ?? 0)) * 1_000_000) / 1_000_000
          : mapped.price;
      // Floor: a non-positive absolute price (a negative combination impact
      // exceeding the base) is never a valid master price — treat it as absent
      // so it surfaces the `no-master-price` blocker downstream instead of
      // publishing a negative/zero price to the marketplace (PR1099 self-review).
      let absolutePrice: number | undefined;
      if (foldedNet !== undefined && foldedNet <= 0) {
        this.logger.warn(
          `Combination ${externalId} resolved to a non-positive master price (${foldedNet}); ` +
            `treating as no-master-price (connection: ${this.connection.id})`
        );
      } else {
        absolutePrice = await this.toGrossCataloguePrice({
          externalProductId: prestashopProductId.externalId,
          product: prestashopProduct,
          netPrice: foldedNet,
          row: combination,
          subject: `combination ${externalId}`,
        });
      }
      // The combination `weight` is an impact on the product weight, so the
      // absolute variant weight is folded here where the product is at hand.
      const variant: ProductVariant = {
        ...mapped,
        ...physicalUnits(combination.weight),
        id: internalId,
      };
      // The resolved gross price is authoritative. Overwrite the mapper's
      // raw-impact `price`; when absent, DELETE it so the raw impact can't leak
      // through (and an absent price stays absent — `price?: number` under
      // exactOptionalPropertyTypes rejects an explicit `undefined`).
      if (absolutePrice !== undefined) {
        variant.price = absolutePrice;
      } else {
        delete variant.price;
      }
      variants.push(variant);
    }
    return variants;
  }

  /** Shop weight/dimension units, or `null` when unresolved or no resolver is wired. */
  private async resolveShopUnits(): Promise<PrestashopShopUnits | null> {
    if (!this.shopUnitsResolver) {
      return null;
    }
    return this.shopUnitsResolver.resolveUnits(this.connection.id, this.httpClient);
  }

  private async resolvePhysicalData(
    product: PrestashopProduct,
    combinationImpact: unknown
  ): Promise<ReturnType<typeof buildPrestashopPhysicalData>> {
    return buildPrestashopPhysicalData(product, combinationImpact, await this.resolveShopUnits());
  }

  /**
   * Build the per-call resolver that turns a combination's
   * `product_option_value` id into `{ groupName, valueName }` (#1050). Returns
   * `undefined` (mapper falls back to the positional shape) when no resolver is
   * wired or the option dictionary can't be fetched — a transient options
   * failure must not break variant sync.
   *
   * @param requiredValueIds - Value ids the combinations reference. An id the
   *   cached dictionary lacks makes the resolver read it again (#4622).
   */
  private async buildOptionValueResolver(
    requiredValueIds: string[]
  ): Promise<OptionValueResolver | undefined> {
    if (!this.attributeResolver) {
      return undefined;
    }
    try {
      const optionMap = await this.attributeResolver.getOptionValueMap(
        this.connection.id,
        this.httpClient,
        (field, langId) => this.productMapper.localizeField(field, langId),
        this.resolveLangId(),
        requiredValueIds
      );
      return (optionValueId: string) => optionMap.get(optionValueId) ?? null;
    } catch (error) {
      this.logger.warn(
        `Failed to resolve PrestaShop option values (connection: ${this.connection.id}); ` +
          `falling back to positional variant attributes: ${(error as Error).message}`
      );
      return undefined;
    }
  }

  /**
   * Resolve the connection's preferred language id for localized reads,
   * supporting both `preferredLanguageId` (current) and `langId` (deprecated),
   * defaulting to 1. Single source for product, product-list, and attribute
   * localization so all three agree on language.
   */
  private resolveLangId(): number {
    const config = this.connection.config as unknown as PrestashopConnectionConfig;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- prestashop connection config is dynamically shaped; narrowed to number | undefined here
    const configLangId: number | undefined = config.preferredLanguageId ?? config.langId;
    return configLangId ?? 1;
  }

  private normalizeEan(value?: string | null): string | null {
    return normalizeToEan13(value ?? null);
  }

  private normalizeGtin(value?: string | null): string | null {
    return normalizeBarcode(value ?? null);
  }

  /**
   * Parse the PrestaShop product `price` field into a domain number.
   * Mirrors `PrestashopProductMapper.parseNumber` semantics — returns
   * `undefined` for null / undefined / non-finite values so the
   * downstream `no-master-price` blocker can surface accurately. Inlined
   * here (rather than reusing the mapper's private `parseNumber`) to
   * avoid widening the mapper's public interface for one call site.
   */
  private parseProductPrice(value: string | number | undefined | null): number | undefined {
    if (value === undefined || value === null) return undefined;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : undefined;
  }

  // Write operations - only product creation is supported (#3935); the rest
  // stay on the PrestaShop admin interface.

  /**
   * Create a simple product in the shop (#3935): a bundle product made in
   * OpenLinker. `price` is GROSS (ADR-077); PrestaShop stores net, so the shop's
   * own tax-rule group for the product's rate is written beside it. Idempotent
   * on `reference` (= SKU): a retry adopts the product a first attempt created.
   * Stock stays 0 here on purpose; OpenLinker computes a bundle's availability
   * from its components.
   */
  async createProduct(product: ProductCreate): Promise<Product> {
    const languageId = String(
      (this.connection.config as Record<string, unknown> | null | undefined)?.['langId'] ?? 1
    );
    const lang = (value: string): Record<string, unknown> => ({
      language: [{ '@_id': languageId, '#text': value }],
    });

    const existing = await this.httpClient.listResources<{ id: string | number; reference?: string }>(
      'products',
      { custom: { reference: product.sku } }
    );
    const adopted = existing.find((row) => String(row.reference ?? '') === product.sku);
    let externalId: string;
    if (adopted !== undefined) {
      externalId = String(adopted.id);
    } else {
      const pricing = await this.resolveCreationPricing(product);
      const rootCategory =
        (this.connection.config as Record<string, unknown> | null | undefined)?.[
          'rootCategoryId'
        ] ?? 2;
      const ean = typeof product['ean'] === 'string' ? normalizeToEan13(product['ean']) : null;
      const slug =
        product.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'product';
      const body: Record<string, unknown> = {
        name: lang(product.name),
        link_rewrite: lang(slug),
        reference: product.sku,
        price: pricing.netPrice,
        id_tax_rules_group: pricing.taxRulesGroupId,
        active: '1',
        state: '1',
        // Omitted, the webservice stores them as 0, and the storefront then
        // refuses to put the product in a cart: a bundle made in OpenLinker
        // could be sold on marketplaces but never in its own shop.
        available_for_order: '1',
        show_price: '1',
        minimal_quantity: '1',
        id_category_default: String(rootCategory),
        associations: { categories: { category: [{ id: String(rootCategory) }] } },
        ...(ean !== null ? { ean13: ean } : {}),
        ...(product.description !== undefined ? { description: lang(product.description) } : {}),
        ...(product.weight !== undefined ? { weight: String(product.weight) } : {}),
      };
      const created = await this.httpClient.createResource<{ id: string | number }>(
        'products',
        body
      );
      externalId = String(created.id);
    }
    const internalId = await this.identifierMapping.getOrCreateInternalId(
      CORE_ENTITY_TYPE.Product,
      externalId,
      this.connection.id
    );
    return this.getProduct(internalId);
  }

  readonly productCreationMode = 'simple-product' as const;

  /** Net price and tax group for a new product, from its gross price and rate code. */
  private async resolveCreationPricing(
    product: ProductCreate
  ): Promise<{ netPrice: string; taxRulesGroupId: string }> {
    const refuse = (message: string): PrestashopApiException =>
      new PrestashopApiException(message, 0);
    const country = await this.resolveSalesCountry();
    if (country === null || !this.taxRateResolver) {
      throw refuse(
        'This PrestaShop connection has no sales country, so the price cannot be split into the tax-excluded price PrestaShop stores. Set "salesCountryIso2" on the connection (for example PL).'
      );
    }
    if (!country.taxesEnabled) {
      return { netPrice: product.price.toFixed(6), taxRulesGroupId: '0' };
    }
    const code = typeof product['taxRate'] === 'string' ? product['taxRate'].trim().toLowerCase() : '';
    const percent =
      code === 'zw' || code === 'np' || code === 'oo'
        ? 0
        : Number.parseFloat(code);
    if (!Number.isFinite(percent) || percent < 0) {
      throw refuse(
        'No tax rate is known for the components, so the price cannot be turned into the tax-excluded price PrestaShop stores. Sync the tax rate of a component first.'
      );
    }
    if (percent === 0) return { netPrice: product.price.toFixed(6), taxRulesGroupId: '0' };
    const group = await this.taxRateResolver.findTaxRulesGroupForRate(
      percent,
      country.countryId,
      this.connection.id,
      this.httpClient
    );
    if (group === null || typeof group === 'object') {
      throw refuse(
        `No active tax-rule group in this shop charges ${String(percent)}% in ${country.iso2}. Create one in PrestaShop first.`
      );
    }
    return {
      netPrice: (product.price / (1 + percent / 100)).toFixed(6),
      taxRulesGroupId: String(group),
    };
  }

  updateProduct(_productId: string, _product: ProductUpdate): Promise<Product> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
    const error = new PrestashopNotSupportedException(
      'Product update is not supported in MVP. Use PrestaShop admin interface or future write-capability adapter.',
      'updateProduct',
      'PrestaShop admin interface'
    );
    return Promise.reject(error);
  }

  deleteProduct(_productId: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
    const error = new PrestashopNotSupportedException(
      'Product deletion is not supported in MVP. Use PrestaShop admin interface or future write-capability adapter.',
      'deleteProduct',
      'PrestaShop admin interface'
    );
    return Promise.reject(error);
  }

  upsertProductVariant(
    _productId: string,
    _variant: ProductVariantCreate
  ): Promise<ProductVariant> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
    const error = new PrestashopNotSupportedException(
      'Variant creation/update is not supported in MVP. Use PrestaShop admin interface or future write-capability adapter.',
      'upsertProductVariant',
      'PrestaShop admin interface'
    );
    return Promise.reject(error);
  }

  /**
   * Return the product's category placement as a neutral `Category[]` ordered
   * root→leaf, so the publish provisioner + builder chain places a
   * PrestaShop-mastered product in the mapped/provisioned destination category
   * instead of "Uncategorized" (#1502).
   *
   * PrestaShop has no product→path endpoint, so the path is reconstructed from
   * the product's `id_category_default` by the shared
   * `PrestashopCategoryPathResolver` (reusing the same walk as the #1096 F3
   * breadcrumb), which excludes the Root/Home pseudo-categories. `depth` is
   * stamped from the root→leaf index so the builder's depth-ordered provision
   * path is deterministic. Best-effort by design: no path resolver wired, no
   * default leaf, or an unresolvable walk yields `[]` (publish uncategorised) -
   * the builder tolerates an empty list.
   *
   * Single-branch by design (#1502 MVP scope): only `id_category_default` is
   * followed, so exactly one root->leaf path is returned. A product's
   * `associations.categories` (a product may sit in several categories) is
   * intentionally ignored - a product whose intended placement lives in a
   * non-default category, or whose default is Home, publishes
   * uncategorised/mis-placed. Multi-branch placement is deferred, matching
   * `toProvisionPath`'s documented single-branch assumption.
   *
   * NOTE: `depth` here is a RELATIVE breadcrumb index (0 = first non-excluded
   * ancestor after Root/Home), unlike sibling `getCategories()`, which reports
   * PrestaShop's ABSOLUTE `level_depth`. The builder only uses `depth` for
   * relative ordering within a single path, so the relative index is sufficient
   * and the two meanings never mix.
   */
  async getProductCategories(productId: string): Promise<Category[]> {
    this.logger.debug(
      `Getting categories for product: ${productId} (connection: ${this.connection.id})`
    );

    const externalIds = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Product,
      productId
    );
    const prestashopId = externalIds.find(
      (e: { connectionId: string }) => e.connectionId === this.connection.id
    );

    if (!prestashopId) {
      const error = new PrestashopResourceNotFoundException(
        `Product not found: ${productId} (no external ID mapping for connection ${this.connection.id})`,
        CORE_ENTITY_TYPE.Product,
        productId,
        this.connection.id
      );
      throw error;
    }

    const prestashopProduct = await this.fetchProductResource(prestashopId.externalId);

    const path = await this.resolveCategoryBreadcrumb(prestashopProduct, this.resolveLangId());

    // `depth` is the RELATIVE root->leaf index (0-based), not PrestaShop's
    // absolute `level_depth` used by `getCategories()` - see the method note.
    return path.map((node, index) => ({ id: node.id, name: node.name, depth: index }));
  }

  assignCategories(_productId: string, _categoryIds: string[]): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call -- prestashop webservice response is dynamically shaped; narrowed by the surrounding mapper / parser
    const error = new PrestashopNotSupportedException(
      'Category assignment is not supported in MVP. Use PrestaShop admin interface or future write-capability adapter.',
      'assignCategories',
      'PrestaShop admin interface'
    );
    return Promise.reject(error);
  }

  async getCategories(): Promise<Category[]> {
    this.logger.debug(`Fetching all categories (connection: ${this.connection.id})`);

    // Shop-wide enumeration, so it gets the wide page budget: a large catalogue
    // legitimately runs to tens of thousands of category rows, and a category
    // missing from this list is unmappable with no error anywhere (#2608).
    const raw = await readAllPrestashopResourcePages<Record<string, unknown>>(
      this.httpClient,
      'categories',
      undefined,
      {
        connectionId: this.connection.id,
        maxRows: PRESTASHOP_UNNARROWED_MAX_ROWS,
      }
    );

    const langId = this.getLangId();

    return raw
      .map((cat) => {
        const id = String(cat['id'] ?? '');
        const nameField = cat['name'];
        let name = `Category ${id}`;
        if (typeof nameField === 'string') {
          name = nameField;
        } else if (Array.isArray(nameField)) {
          const lang = (
            nameField as Array<{ language?: Array<{ attrs?: { id: string }; value: string }> }>
          )
            .flatMap((n) => n.language ?? [])
            .find((l) => String(l.attrs?.id) === String(langId));
          if (lang) {
            name = lang.value;
          }
        }

        const parentId = String(cat['id_parent'] ?? '0');
        const depth = Number(cat['level_depth'] ?? 0);

        return {
          id,
          name,
          parentId: parentId === '0' ? undefined : parentId,
          depth,
          active: String(cat['active']) === '1',
        };
      })
      .filter((c) => Number(c.depth) > 0); // Exclude root node
  }

  private getLangId(): number {
    const config = this.connection.config as Record<string, unknown> | undefined;
    return Number(config?.['languageId'] ?? 1);
  }

  async searchProducts(_query: string, _filters?: ProductFilters): Promise<Product[]> {
    // For MVP, we can use getProducts with query filter
    return this.getProducts({
      ..._filters,
      query: _query,
    });
  }

  /**
   * Build PrestaShop filters from ProductFilters
   */
  private buildPrestashopFilters(filters?: ProductFilters): {
    ids?: (string | number)[];
    sort?: PrestashopSort[];
    custom?: Record<string, string | number | (string | number)[]>;
  } {
    if (!filters) {
      return { sort: ['id_ASC'] };
    }

    const prestashopFilters: {
      ids?: (string | number)[];
      sort?: PrestashopSort[];
      custom?: Record<string, string | number | (string | number)[]>;
    } = {};

    if (filters.externalIds && filters.externalIds.length > 0) {
      prestashopFilters.ids = [...filters.externalIds];
    }

    // Primary-key order, so a caller paging this read tiles the catalogue
    // instead of trusting whatever order MySQL returns.
    prestashopFilters.sort = ['id_ASC'];

    // Status filter
    if (filters.status) {
      prestashopFilters.custom = {
        ...prestashopFilters.custom,
        active: filters.status === 'active' ? 1 : 0,
      };
    }

    // Category filter (if supported)
    if (filters.categoryIds && filters.categoryIds.length > 0) {
      // Note: PrestaShop category filtering requires fetching products by category
      // For MVP, we'll skip this and filter in memory if needed
      this.logger.debug('Category filtering not fully implemented in MVP');
    }

    return prestashopFilters;
  }
}

/**
 * A fractional rate (`0.23`) becomes the neutral percent code (`'23'`, #2247).
 *
 * Rounded to four decimals before scaling so `0.23 * 100` cannot surface as
 * `23.000000000000004`, and trailing zeros are dropped so an integer rate
 * reads `'23'` rather than `'23.00'` - the FA(3) map and the Erli enum are
 * both keyed on the bare form.
 */
function formatRateAsPercentCode(rate: number): string {
  const percent = Math.round(rate * 10000) / 100;
  return Number.isInteger(percent) ? String(percent) : String(Number(percent.toFixed(2)));
}
